const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const LPO = require('../models/LPO');


// const generatelpoId = async (prefix = 'P-#', length = 2) => {
//   const count = await lpo.countDocuments();
//   const currentYear = new Date().getFullYear();
//   const lastTwoDigits = currentYear.toString().slice(-2);
//   const sequenceNumber = count === 0 ? 43 : count + 1;
//   return prefix + sequenceNumber + `/${lastTwoDigits}`;
// };


const generatelpoId = async (prefix = 'LPO-#') => {
  const currentYear = new Date().getFullYear();
  const lastTwoDigits = currentYear.toString().slice(-2);
  
  // Find the most recent lpo to check the year
  const lastlpo = await LPO.findOne()
    .sort({ createdAt: -1 })
    .select('lpoId createdAt');
  
  let sequenceNumber;
  
  if (!lastlpo) {
    // First lpo ever - start from 43
    sequenceNumber = 43;
  } else {
    // Extract year from the last lpo's ID or creation date
    const lastlpoYear = lastlpo.createdAt 
      ? new Date(lastlpo.createdAt).getFullYear()
      : parseInt(lastlpo.lpoId.split('/')[1]) + 2000;
    
    if (lastlpoYear < currentYear) {
      // New year - reset to 1
      sequenceNumber = 1;
    } else {
      // Same year - increment from the last number
      const match = lastlpo.lpoId.match(new RegExp(`^${prefix}(\\d+)/`));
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
    req.body.lpoId = await generatelpoId();
    // console.log(req.body)
    const lpo = new LPO(req.body);
    await lpo.save();
    res.status(201).send(lpo);

  } catch (error) {
    console.log(error.message)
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
      .populate('items.service.code');
      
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


// Delete a lpo
router.delete('/:id', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).send({ error: 'Invalid lpo ID' });
    }
    
    const lpo = await lpo.findByIdAndDelete(req.params.id);
    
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
    
    const lpo = await lpo.findByIdAndUpdate(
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