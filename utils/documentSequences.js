const mongoose = require('mongoose');
const Counter = require('../models/Counter');

const INVOICE_TRACKS = ['structured', 'unstructured'];

const TRACK_ALIASES = {
  structured: 'structured',
  structure: 'structured',
  formal: 'structured',
  unstructured: 'unstructured',
  unstructure: 'unstructured',
  informal: 'unstructured',
  manual: 'unstructured',
};

const DOCUMENT_DEFAULTS = {
  invoice: {
    structured: {
      startValue: 60,
      prefix: 'INV-',
      padding: 4,
      label: 'Structured invoice',
    },
    unstructured: {
      startValue: 1,
      prefix: 'USTR-INV-',
      padding: 4,
      label: 'Unstructured invoice',
    },
  },
  proforma: {
    default: {
      startValue: 43,
      prefix: 'P-#',
      padding: 0,
      useShortYearSuffix: true,
      label: 'Proforma invoice',
    },
  },
  lpo: {
    default: {
      startValue: 43,
      prefix: 'LPO-#',
      padding: 0,
      useShortYearSuffix: true,
      label: 'Local Purchase Order',
    },
  },
  customer: {
    default: {
      startValue: 1,
      prefix: 'C',
      padding: 4,
      periodKey: 'global',
      label: 'Customer',
    },
  },
};

function normalizeTrack(track = 'default') {
  return TRACK_ALIASES[String(track).toLowerCase()] || String(track || 'default').toLowerCase();
}

function getFiscalYear(date = new Date()) {
  return String(new Date(date).getFullYear());
}

function getShortYear(date = new Date()) {
  return getFiscalYear(date).slice(-2);
}

function buildCounterId(documentType, track, periodKey) {
  return `${documentType}:${track}:${periodKey}`;
}

function getDefaults(documentType, track, date = new Date()) {
  const normalizedTrack = normalizeTrack(track);
  const documentDefaults = DOCUMENT_DEFAULTS[documentType];
  if (!documentDefaults) {
    throw new Error(`Unsupported document type: ${documentType}`);
  }

  const defaults = documentDefaults[normalizedTrack] || documentDefaults.default;
  if (!defaults) {
    throw new Error(`Unsupported ${documentType} track: ${track}`);
  }

  return {
    track: normalizedTrack,
    startValue: defaults.startValue,
    prefix: defaults.prefix || '',
    suffix: defaults.suffix || '',
    padding: defaults.padding || 0,
    label: defaults.label,
    periodKey: defaults.periodKey || getFiscalYear(date),
    useShortYearSuffix: Boolean(defaults.useShortYearSuffix),
  };
}

function formatSequenceNumber(sequence, options) {
  const numericPart = options.padding > 0
    ? String(sequence).padStart(options.padding, '0')
    : String(sequence);

  const suffix = options.useShortYearSuffix
    ? `/${getShortYear(options.date)}`
    : options.suffix || '';

  return `${options.prefix || ''}${numericPart}${suffix}`;
}

async function ensureCounter({ documentType, track = 'default', periodKey, date = new Date(), session }) {
  const defaults = getDefaults(documentType, track, date);
  const resolvedPeriod = periodKey || defaults.periodKey;
  const counterId = buildCounterId(documentType, defaults.track, resolvedPeriod);

  return Counter.findOneAndUpdate(
    { _id: counterId },
    {
      $setOnInsert: {
        _id: counterId,
        documentType,
        track: defaults.track,
        periodKey: resolvedPeriod,
        seq: defaults.startValue - 1,
        startValue: defaults.startValue,
        prefix: defaults.prefix,
        suffix: defaults.suffix,
        padding: defaults.padding,
        label: defaults.label,
      },
    },
    { new: true, upsert: true, session }
  );
}

async function reserveDocumentNumber({ documentType, track = 'default', date = new Date(), periodKey, session }) {
  const defaults = getDefaults(documentType, track, date);
  const resolvedPeriod = periodKey || defaults.periodKey;
  const counterId = buildCounterId(documentType, defaults.track, resolvedPeriod);

  await ensureCounter({
    documentType,
    track: defaults.track,
    periodKey: resolvedPeriod,
    date,
    session,
  });

  const counter = await Counter.findOneAndUpdate(
    { _id: counterId },
    { $inc: { seq: 1 } },
    { new: true, session }
  );

  if (!counter) {
    throw new Error(`Unable to reserve ${documentType} number for ${defaults.track}`);
  }

  return {
    counterId,
    documentType,
    track: defaults.track,
    periodKey: resolvedPeriod,
    sequence: counter.seq,
    number: formatSequenceNumber(counter.seq, {
      ...defaults,
      prefix: counter.prefix ?? defaults.prefix,
      suffix: counter.suffix ?? defaults.suffix,
      padding: Number.isInteger(counter.padding) ? counter.padding : defaults.padding,
      date,
    }),
  };
}

async function listCounters() {
  await Promise.all([
    ensureCounter({ documentType: 'invoice', track: 'structured' }),
    ensureCounter({ documentType: 'invoice', track: 'unstructured' }),
    ensureCounter({ documentType: 'proforma' }),
    ensureCounter({ documentType: 'lpo' }),
    ensureCounter({ documentType: 'customer' }),
  ]);

  const counters = await Counter.find({ documentType: { $exists: true } })
    .sort({ documentType: 1, track: 1, periodKey: -1 })
    .lean();
  return counters.map((counter) => {
    const defaults = getDefaults(counter.documentType, counter.track);
    const nextSequence = counter.seq + 1;
    return {
      ...counter,
      nextSequence,
      nextNumber: formatSequenceNumber(nextSequence, {
        ...defaults,
        prefix: counter.prefix,
        suffix: counter.suffix,
        padding: counter.padding,
        date: new Date(`${counter.periodKey}-01-01`),
      }),
    };
  });
}

async function withOptionalTransaction(work) {
  const session = await mongoose.startSession();

  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (error) {
    const message = error.message || '';
    const transactionUnsupported = [
      'Transaction numbers are only allowed',
      'transactions are not supported',
      'This MongoDB deployment does not support retryable writes',
    ].some((fragment) => message.includes(fragment));

    if (transactionUnsupported) {
      return work(undefined);
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

module.exports = {
  INVOICE_TRACKS,
  normalizeTrack,
  reserveDocumentNumber,
  listCounters,
  withOptionalTransaction,
};
