const express = require('express');
const router = express.Router();
const Quotation = require('../models/Quotation');
const mongoose = require('mongoose');


// const generateQuotationId = async (prefix = 'P-#', length = 2) => {
//   const count = await Quotation.countDocuments();
//   const currentYear = new Date().getFullYear();
//   const lastTwoDigits = currentYear.toString().slice(-2);
//   const sequenceNumber = count === 0 ? 43 : count + 1;
//   return prefix + sequenceNumber + `/${lastTwoDigits}`;
// };


const generateQuotationId = async (prefix = 'P-#') => {
  const currentYear = new Date().getFullYear();
  const lastTwoDigits = currentYear.toString().slice(-2);
  
  // Find the most recent quotation to check the year
  const lastQuotation = await Quotation.findOne()
    .sort({ createdAt: -1 })
    .select('quotationId createdAt');
  
  let sequenceNumber;
  
  if (!lastQuotation) {
    // First quotation ever - start from 43
    sequenceNumber = 43;
  } else {
    // Extract year from the last quotation's ID or creation date
    const lastQuotationYear = lastQuotation.createdAt 
      ? new Date(lastQuotation.createdAt).getFullYear()
      : parseInt(lastQuotation.quotationId.split('/')[1]) + 2000;
    
    if (lastQuotationYear < currentYear) {
      // New year - reset to 1
      sequenceNumber = 1;
    } else {
      // Same year - increment from the last number
      const match = lastQuotation.quotationId.match(new RegExp(`^${prefix}(\\d+)/`));
      if (match && match[1]) {
        sequenceNumber = parseInt(match[1]) + 1;
      } else {
        sequenceNumber = 43; // Fallback
      }
    }
  }
  
  return `${prefix}${sequenceNumber}/${lastTwoDigits}`;
};


router.post('/', async (req, res) => {
  try {
    req.body.quotationId = await generateQuotationId();
    // console.log(req.body)
    const quotation = new Quotation(req.body);
    await quotation.save();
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
      .populate('items.service.code');
      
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
      return res.status(404).send({ error: 'Invalid lpo ID' });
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
    
    const lpo = await Quotation.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    ).populate('billedBy').populate('billedTo').populate('items.service');
    
    if (!lpo) {
      return res.status(404).send({ error: 'lpo not found' });
    }
    
    res.send(lpo);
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
    
    const quotation = await Quotation.findByIdAndDelete(req.params.id);
    
    if (!quotation) {
      return res.status(404).send({ error: 'Quotation not found' });
    }
    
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