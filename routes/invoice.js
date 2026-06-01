const express = require('express');
const router = express.Router();
const Invoice = require('../models/Invoice');
const Quotation = require('../models/Quotation');
const { randomUUID } = require('crypto');

const {
  INVOICE_TRACKS,
  listCounters,
  normalizeTrack,
  reserveDocumentNumber,
  withOptionalTransaction,
} = require('../utils/documentSequences');

const populateInvoice = {
  path: 'quotation',
  populate: [
    { path: 'billedTo' },
    { path: 'billedBy' },
    { path: 'items.service' },
    { path: 'items.code' },
  ],
};

function calculateDueDate(invoiceDate) {
  const date = invoiceDate ? new Date(invoiceDate) : new Date();
  date.setDate(date.getDate() + 30);
  return date;
}

function normalizeItems(items = []) {
  return items.map((item) => ({
    ...item,
    service: item.service && typeof item.service === 'object' ? item.service._id : (item.service || undefined),
    code: item.code && typeof item.code === 'object' ? item.code._id : (item.code || undefined),
    quantity: Number(item.quantity || 1),
    unitCost: Number(item.unitCost || 0),
    vat: Number(item.vat || 0),
    total: Number(item.total || 0),
  }));
}

function pickDefined(source, keys) {
  return keys.reduce((picked, key) => {
    if (source[key] !== undefined) {
      picked[key] = source[key];
    }
    return picked;
  }, {});
}

function getIdempotencyKey(req) {
  return req.get('Idempotency-Key') || req.body.idempotencyKey || randomUUID();
}

function getInvoiceTrack(req) {
  const requestedTrack = req.body.invoiceTrack || req.body.track || req.body.invoiceType || 'structured';
  const track = normalizeTrack(requestedTrack);

  if (!INVOICE_TRACKS.includes(track)) {
    const error = new Error('invoiceTrack must be either "structured" or "unstructured"');
    error.statusCode = 400;
    throw error;
  }

  return track;
}

async function getOrCreateQuotation(req, session) {
  const { quotation } = req.body;

  if (quotation) {
    const quotationData = await Quotation.findById(quotation)
      .populate('billedTo')
      .populate('billedBy')
      .session(session || null);

    if (!quotationData) {
      const error = new Error('Quotation not found');
      error.statusCode = 404;
      throw error;
    }

    if (quotationData.status !== 'approved') {
      const error = new Error('Only approved quotations can be converted to invoices');
      error.statusCode = 400;
      throw error;
    }

    if (quotationData.convertedToInvoice && quotationData.invoice) {
      const error = new Error('This quotation has already been converted to an invoice');
      error.statusCode = 409;
      throw error;
    }

    return quotationData;
  }

  const proformaNumber = await reserveDocumentNumber({
    documentType: 'proforma',
    date: req.body.quotationDate || req.body.invoiceDate || new Date(),
    session,
  });

  const quotationData = new Quotation({
    ...req.body,
    quotationId: proformaNumber.number,
    status: 'approved',
    items: normalizeItems(req.body.items),
  });

  await quotationData.save({ session });
  return quotationData;
}

router.get('/counters', async (req, res) => {
  try {
    const counters = await listCounters();
    res.status(200).json(counters);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/', async (req, res) => {
  const idempotencyKey = getIdempotencyKey(req);
  console.log(req.body)
  console.log(idempotencyKey)
  try {
    
    if (idempotencyKey) {
      const existingInvoice = await Invoice.findOne({ idempotencyKey }).populate(populateInvoice);
      if (existingInvoice) {
        return res.status(200).json(existingInvoice);
      }
    }

    const track = getInvoiceTrack(req);

    const invoice = await withOptionalTransaction(async (session) => {
      const quotationData = await getOrCreateQuotation(req, session);
      const invoiceDate = req.body.invoiceDate || new Date();
      const invoiceNumber = await reserveDocumentNumber({
        documentType: 'invoice',
        track,
        date: invoiceDate,
        session,
      });

      const invoiceDoc = new Invoice({
        invoiceNumber: invoiceNumber.number,
        invoiceTrack: invoiceNumber.track,
        sequenceNumber: invoiceNumber.sequence,
        periodKey: invoiceNumber.periodKey,
        idempotencyKey,
        quotation: quotationData._id,
        invoiceDate,
        dueDate: req.body.dueDate || calculateDueDate(invoiceDate),
        status: req.body.invoiceStatus || req.body.status || 'unpaid',
        paymentTerms: req.body.paymentTerms || 'Due on receipt',
        totalAmount: req.body.totalAmount || quotationData.totalAmount,
        paymentMethod: req.body.paymentMethod || '',
        notes: req.body.notes,
        extraEmail: req.body.extraEmail,
        issuedAt: new Date(),
        auditTrail: [{
          action: 'issued',
          message: `Issued ${invoiceNumber.track} invoice ${invoiceNumber.number}`,
        }],
      });

      await invoiceDoc.save({ session });

      quotationData.convertedToInvoice = true;
      quotationData.invoice = invoiceDoc._id;
      await quotationData.save({ session });

      return invoiceDoc;
    });

    const populatedInvoice = await Invoice.findById(invoice._id).populate(populateInvoice);
    res.status(201).json(populatedInvoice);
  } catch (error) {
    console.log(error)
    const statusCode = error.statusCode || (error.code === 11000 ? 409 : 500);
    const message = error.code === 11000
      ? 'A document with this number already exists. Please retry the operation.'
      : error.message;

    res.status(statusCode).json({ message });
  }
});

router.get('/', async (req, res) => {
  try {
    const { track, status } = req.query;
    const filter = {};

    if (track) filter.invoiceTrack = normalizeTrack(track);
    if (status) filter.status = status;

    const invoices = await Invoice.find(filter)
      .sort({ createdAt: -1 })
      .populate(populateInvoice);

    const now = new Date();
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();

    let prevMonth = currentMonth - 1;
    let prevYear = currentYear;
    if (prevMonth === 0) {
      prevMonth = 12;
      prevYear -= 1;
    }

    const amountProjection = {
      totalAmountNum: {
        $convert: {
          input: '$totalAmount',
          to: 'double',
          onError: 0,
          onNull: 0,
        },
      },
    };

    const [
      currentMonthCounts,
      previousMonthCounts,
      totalAmounts,
      paidAmounts,
      statusCounts,
      trackCounts,
    ] = await Promise.all([
      Invoice.aggregate([
        {
          $match: {
            $expr: {
              $and: [
                { $eq: [{ $month: '$createdAt' }, currentMonth] },
                { $eq: [{ $year: '$createdAt' }, currentYear] },
              ],
            },
          },
        },
        { $group: { _id: '$status', count: { $sum: 1 } } },
        { $project: { status: '$_id', count: 1, _id: 0 } },
      ]),
      Invoice.aggregate([
        {
          $match: {
            $expr: {
              $and: [
                { $eq: [{ $month: '$createdAt' }, prevMonth] },
                { $eq: [{ $year: '$createdAt' }, prevYear] },
              ],
            },
          },
        },
        { $group: { _id: '$status', count: { $sum: 1 } } },
        { $project: { status: '$_id', count: 1, _id: 0 } },
      ]),
      Invoice.aggregate([
        { $match: { status: { $ne: 'draft' } } },
        { $addFields: amountProjection },
        { $group: { _id: null, totalAmount: { $sum: '$totalAmountNum' }, count: { $sum: 1 } } },
      ]),
      Invoice.aggregate([
        { $match: { status: 'paid' } },
        { $addFields: amountProjection },
        { $group: { _id: null, totalAmount: { $sum: '$totalAmountNum' }, count: { $sum: 1 } } },
      ]),
      Invoice.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 } } },
        { $project: { status: '$_id', count: 1, _id: 0 } },
      ]),
      Invoice.aggregate([
        { $group: { _id: '$invoiceTrack', count: { $sum: 1 } } },
        { $project: { track: '$_id', count: 1, _id: 0 } },
      ]),
    ]);

    const currentCounts = {};
    currentMonthCounts.forEach((item) => {
      currentCounts[item.status] = item.count;
    });

    const previousCounts = {};
    previousMonthCounts.forEach((item) => {
      previousCounts[item.status] = item.count;
    });

    const statusChanges = {};
    const allStatuses = new Set([
      ...Object.keys(currentCounts),
      ...Object.keys(previousCounts),
    ]);

    allStatuses.forEach((statusKey) => {
      const current = currentCounts[statusKey] || 0;
      const previous = previousCounts[statusKey] || 0;
      statusChanges[statusKey] = previous === 0
        ? (current > 0 ? 100 : 0)
        : Number((((current - previous) / previous) * 100).toFixed(2));
    });

    const counts = {};
    statusCounts.forEach((item) => {
      counts[item.status] = item.count;
    });

    const countsByTrack = {};
    trackCounts.forEach((item) => {
      countsByTrack[item.track || 'structured'] = item.count;
    });

    res.status(200).json({
      invoices,
      statusCounts: counts,
      trackCounts: countsByTrack,
      monthlyStatusChanges: statusChanges,
      currentMonthCounts: currentCounts,
      previousMonthCounts: previousCounts,
      totalAmountExceptDraft: totalAmounts[0]?.totalAmount || 0,
      totalPaidAmount: paidAmounts[0]?.totalAmount || 0,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id).populate(populateInvoice);
    if (!invoice) {
      return res.status(404).json({ message: 'Invoice not found' });
    }

    res.status(200).json(invoice);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.patch('/:id', async (req, res) => {
  try {
    const updatedInvoice = await withOptionalTransaction(async (session) => {
      const invoice = await Invoice.findById(req.params.id).session(session || null);
      if (!invoice) {
        const error = new Error('Invoice not found');
        error.statusCode = 404;
        throw error;
      }

      const invoiceUpdates = pickDefined(req.body, [
        'invoiceDate',
        'dueDate',
        'status',
        'paymentTerms',
        'paymentMethod',
        'totalAmount',
        'notes',
        'extraEmail',
      ]);

      if (req.body.invoiceNumber !== undefined) {
        const invoiceNumber = String(req.body.invoiceNumber || '').trim();
        if (!invoiceNumber) {
          const error = new Error('Invoice number cannot be empty');
          error.statusCode = 400;
          throw error;
        }

        const existingNumber = await Invoice.findOne({
          _id: { $ne: invoice._id },
          invoiceNumber,
        }).session(session || null);

        if (existingNumber) {
          const error = new Error('Invoice number is already in use');
          error.statusCode = 409;
          throw error;
        }

        invoiceUpdates.invoiceNumber = invoiceNumber;
      }

      if (invoiceUpdates.status) {
        const allowedStatuses = ['draft', 'unpaid', 'paid', 'overdue', 'cancelled'];
        if (!allowedStatuses.includes(invoiceUpdates.status)) {
          const error = new Error('Invalid invoice status');
          error.statusCode = 400;
          throw error;
        }
      }

      const quotationUpdates = pickDefined(req.body, [
        'billedBy',
        'billedTo',
        'currency',
        'referenceNumber',
        'enableTax',
        'roundOffTotal',
        'termsConditions',
        'additionalNotes',
        'totalAmount',
      ]);

      if (req.body.items) {
        quotationUpdates.items = normalizeItems(req.body.items);
      }

      if (req.body.quotationDate || req.body.invoiceDate) {
        quotationUpdates.quotationDate = req.body.quotationDate || req.body.invoiceDate;
      }

      if (Object.keys(quotationUpdates).length > 0) {
        await Quotation.findByIdAndUpdate(
          invoice.quotation,
          {
            ...quotationUpdates,
            updatedAt: new Date(),
          },
          { new: true, runValidators: true, session }
        );
      }

      const changedFields = Object.keys(invoiceUpdates);
      const invoiceDoc = await Invoice.findByIdAndUpdate(
        invoice._id,
        {
          $set: {
            ...invoiceUpdates,
            updatedAt: new Date(),
          },
          ...(changedFields.length > 0
            ? {
                $push: {
                  auditTrail: {
                    action: 'updated',
                    message: `Updated invoice fields: ${changedFields.join(', ')}`,
                  },
                },
              }
            : {}),
        },
        { new: true, runValidators: true, session }
      );

      return invoiceDoc;
    });

    const populatedInvoice = await Invoice.findById(updatedInvoice._id).populate(populateInvoice);
    res.status(200).json(populatedInvoice);
  } catch (error) {
    const statusCode = error.statusCode || (error.code === 11000 ? 409 : 400);
    const message = error.code === 11000 ? 'Invoice number is already in use' : error.message;
    res.status(statusCode).json({ message });
  }
});

router.patch('/:id/status', async (req, res) => {
  try {
    const allowedStatuses = ['draft', 'unpaid', 'paid', 'overdue', 'cancelled'];
    const { status } = req.body;

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ message: 'Invalid invoice status' });
    }

    const invoice = await Invoice.findByIdAndUpdate(
      req.params.id,
      {
        status,
        updatedAt: new Date(),
        $push: {
          auditTrail: {
            action: 'status_changed',
            message: `Status changed to ${status}`,
          },
        },
      },
      { new: true, runValidators: true }
    ).populate(populateInvoice);

    if (!invoice) {
      return res.status(404).json({ message: 'Invoice not found' });
    }

    res.status(200).json(invoice);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
});

module.exports = router;
