const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const LPO = require('../models/LPO');
const {
  reserveDocumentNumber,
  withOptionalTransaction,
} = require('../utils/documentSequences');


router.post('/', async (req, res) => {
  try {
    // Normalize items the same way the PATCH route does, so POST isn't more
    // fragile than PATCH for the same payload.
    if (Array.isArray(req.body.items)) {
      req.body.items = req.body.items.map((item) => {
        if (item.service && typeof item.service === 'object') {
          item.service = item.service._id || item.service;
        }
        if (item.code && typeof item.code === 'object') {
          item.code = item.code._id || item.code;
        }
        if (typeof item.quantity === 'string') item.quantity = Number(item.quantity);
        if (typeof item.unitCost === 'string') item.unitCost = Number(item.unitCost);
        if (typeof item.vat === 'string') item.vat = Number(item.vat);
        if (typeof item.total === 'string') item.total = Number(item.total);
        return item;
      });
    }

    // Fail fast with a clear message instead of an opaque Mongoose cast error.
    if (!req.body.billedBy) {
      return res.status(400).send({ error: 'billedBy (company) is required' });
    }
    if (!req.body.billedTo) {
      return res.status(400).send({ error: 'billedTo (vendor/customer) is required' });
    }
    const badItem = (req.body.items || []).find((item) => !item.service || !item.code);
    if (badItem) {
      return res.status(400).send({
        error: 'Each item requires a Service Code and a Service. Pick a Service Code before adding a service.',
      });
    }

    const lpo = await withOptionalTransaction(async (session) => {
      const documentNumber = await reserveDocumentNumber({
        documentType: 'lpo',
        date: req.body.lpoDate || req.body.quotationDate || new Date(),
        session,
      });

      const lpoDoc = new LPO({
        ...req.body,
        lpoId: documentNumber.number,
        lpoDate: req.body.lpoDate || req.body.quotationDate || new Date(),
      });

      await lpoDoc.save({ session });
      return lpoDoc;
    });

    res.status(201).send(lpo);

  } catch (error) {
    console.error('POST /api/lpo failed:', error.message);
    res.status(400).send({ error: error.message });
  }
});

// Get all lpos
router.get('/', async (req, res) => {
  try {
    const { status, billedTo, billedBy } = req.query;
    const filter = {};
    
    if (status) filter.status = status;
    if (billedTo) filter.billedTo = billedTo;
    if (billedBy) filter.billedBy = billedBy;
    
    const lpos = await LPO.find(filter).sort({ createdAt: -1 })
      .populate('billedBy')
      .populate('billedTo')
      .populate('items.service')
      .populate('items.code');
      
    res.send(lpos);
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

// Get a single lpo by ID
router.get('/:id', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).send({ error: 'Invalid lpo ID' });
    }
    
    const lpo = await LPO.findById(req.params.id)
      .populate('billedBy')
      .populate('billedTo')
      .populate('items.service')
      .populate('items.code');
      
    if (!lpo) {
      return res.status(404).send({ error: 'lpo not found' });
    }
    
    res.send(lpo);
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

// Update a lpo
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
    
    const lpo = await LPO.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    ).populate('billedBy').populate('billedTo').populate('items.service').populate('items.code');
    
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


// Delete a lpo
router.delete('/:id', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).send({ error: 'Invalid lpo ID' });
    }
    
    const lpo = await LPO.findByIdAndDelete(req.params.id);
    
    if (!lpo) {
      return res.status(404).send({ error: 'lpo not found' });
    }
    
    res.send({ message: 'lpo deleted successfully' });
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

// Update lpo status
router.patch('/:id/status', async (req, res) => {
  try {
    const { status } = req.body;
    if (!['draft', 'pending', 'approved', 'rejected'].includes(status)) {
      return res.status(400).send({ error: 'Invalid status' });
    }
    
    const lpo = await LPO.findByIdAndUpdate(
      req.params.id,
      { status },
      { new: true }
    ).populate('billedBy').populate('billedTo');
    
    if (!lpo) {
      return res.status(404).send({ error: 'lpo not found' });
    }
    
    res.send(lpo);
  } catch (error) {
    res.status(400).send({ error: error.message });
  }
});

// Calculate totals for a lpo
router.get('/:id/totals', async (req, res) => {
  try {
    const lpo = await LPO.findById(req.params.id);
    if (!lpo) {
      return res.status(404).send({ error: 'lpo not found' });
    }
    
    const subtotal = lpo.items.reduce((sum, item) => sum + (item.quantity * item.unitCost), 0);
    const taxTotal = lpo.items.reduce((sum, item) => {
      return sum + (item.quantity * item.unitCost * (item.vat / 100));
    }, 0);
    
    const discountAmount = subtotal * (lpo.discount / 100);
    const total = subtotal + taxTotal - discountAmount;
    
    res.send({
      subtotal,
      taxTotal,
      discount: lpo.discount,
      discountAmount,
      total: lpo.roundOffTotal ? Math.round(total) : total
    });
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

module.exports = router;
