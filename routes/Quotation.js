const express = require('express');
const router = express.Router();
const Quotation = require('../models/Quotation');
const Invoice = require('../models/Invoice');
const mongoose = require('mongoose');
const {
  reserveDocumentNumber,
  withOptionalTransaction,
} = require('../utils/documentSequences');


router.post('/', async (req, res) => {
  try {
    const quotation = await withOptionalTransaction(async (session) => {
      const documentNumber = await reserveDocumentNumber({
        documentType: 'proforma',
        date: req.body.quotationDate || new Date(),
        session,
      });

      const quotationDoc = new Quotation({
        ...req.body,
        quotationId: documentNumber.number,
      });

      await quotationDoc.save({ session });
      return quotationDoc;
    });

    res.status(201).send(quotation);

  } catch (error) {
    res.status(400).send({ error: error.message });
  }
});

// Get all quotations
router.get('/', async (req, res) => {
  try {
    const { status, billedTo, billedBy } = req.query;
    const filter = {};
    
    if (status) filter.status = status;
    if (billedTo) filter.billedTo = billedTo;
    if (billedBy) filter.billedBy = billedBy;
    
    const quotations = await Quotation.find(filter).sort({ createdAt: -1 })
      .populate('billedBy')
      .populate('billedTo')
      .populate('items.service')
      .populate('items.code');
      
    res.send(quotations);
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

// Get a single quotation by ID
router.get('/:id', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).send({ error: 'Invalid quotation ID' });
    }
    
    const quotation = await Quotation.findById(req.params.id)
      .populate('billedBy')
      .populate('billedTo')
      .populate('items.service')
      .populate('items.code');
      
    if (!quotation) {
      return res.status(404).send({ error: 'Quotation not found' });
    }
    
    res.send(quotation);
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

// Update a quotation
router.patch('/:id', async (req, res) => {
//   console.log(req.params.id);
//   console.log(JSON.stringify(req.body, null, 2)); // Better logging
  
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).send({ error: 'Invalid quotation ID' });
    }
    
    // Transform items to ensure proper structure
    if (req.body.items) {
      req.body.items = req.body.items.map(item => {
        // Ensure service is just the ObjectId string, not an object
        if (item.service && typeof item.service === 'object') {
          // If service is an object with _id, extract just the _id
          item.service = item.service._id || item.service;
        }
        
        // Ensure code is just the ObjectId string, not an object
        if (item.code && typeof item.code === 'object') {
          item.code = item.code._id || item.code;
        }
        
        // Convert string numbers to actual numbers
        if (typeof item.quantity === 'string') item.quantity = Number(item.quantity);
        if (typeof item.unitCost === 'string') item.unitCost = Number(item.unitCost);
        if (typeof item.vat === 'string') item.vat = Number(item.vat);
        if (typeof item.total === 'string') item.total = Number(item.total);
        
        return item;
      });
    }
    
    const quotation = await Quotation.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    ).populate('billedBy').populate('billedTo').populate('items.service').populate('items.code');
    
    if (!quotation) {
      return res.status(404).send({ error: 'Quotation not found' });
    }
    
    res.send(quotation);
  } catch (error) {
    // console.log('Error:', error.message);
    // console.log('Full error:', error);
    res.status(400).send({ error: error.message });
  }
});

// Delete a quotation
router.delete('/:id', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).send({ error: 'Invalid quotation ID' });
    }
    
    const quotation = await Quotation.findById(req.params.id);
    
    if (!quotation) {
      return res.status(404).send({ error: 'Quotation not found' });
    }

    if (quotation.invoice) {
      await Invoice.findByIdAndDelete(quotation.invoice);
    }

    await Quotation.findByIdAndDelete(req.params.id);
    
    res.send({ message: 'Quotation deleted successfully' });
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

// Update quotation status
router.patch('/:id/status', async (req, res) => {
  try {
    const { status } = req.body;
    if (!['draft', 'pending', 'approved', 'rejected'].includes(status)) {
      return res.status(400).send({ error: 'Invalid status' });
    }
    
    const quotation = await Quotation.findByIdAndUpdate(
      req.params.id,
      { status },
      { new: true }
    ).populate('billedBy').populate('billedTo');
    
    if (!quotation) {
      return res.status(404).send({ error: 'Quotation not found' });
    }
    
    res.send(quotation);
  } catch (error) {
    res.status(400).send({ error: error.message });
  }
});

// Calculate totals for a quotation
router.get('/:id/totals', async (req, res) => {
  try {
    const quotation = await Quotation.findById(req.params.id);
    if (!quotation) {
      return res.status(404).send({ error: 'Quotation not found' });
    }
    
    const subtotal = quotation.items.reduce((sum, item) => sum + (item.quantity * item.unitCost), 0);
    const taxTotal = quotation.items.reduce((sum, item) => {
      return sum + (item.quantity * item.unitCost * (item.vat / 100));
    }, 0);
    
    const discountAmount = subtotal * (quotation.discount / 100);
    const total = subtotal + taxTotal - discountAmount;
    
    res.send({
      subtotal,
      taxTotal,
      discount: quotation.discount,
      discountAmount,
      total: quotation.roundOffTotal ? Math.round(total) : total
    });
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

module.exports = router;
