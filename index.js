require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const dotenv = require('dotenv');
const morgan = require('morgan');
const cors = require('cors');
const connectDB = require('./config/db');

// Load config
// dotenv.config({ path: './config/config.env' });

// Connect to MongoDB
connectDB();

// Initialize app
const app = express();
app.disable('x-powered-by');

// Middleware
app.use(cors());
app.use(express.json());
app.use(morgan('dev'));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  next();
});

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/user', require('./routes/user'));

app.use('/api/quotations', require('./routes/quotationRoutes'));
app.use('/api/customers', require('./routes/customerRoutes'));
app.use('/api/companies', require('./routes/companyRoutes'));

app.use('/api/services', require('./routes/service'));
app.use('/api/quotation', require('./routes/Quotation'));
app.use('/api/invoice', require('./routes/invoice'));
app.use('/api/lpo', require('./routes/lpo'));

// Error handling middleware
app.use(require('./middlewares/errorHandler'));

// console.log(process.env.PORT)
const PORT = process.env.PORT || 5001;

app.listen(PORT, () => {
  console.log(`Server running in ${process.env.NODE_ENV} mode on port ${PORT}`);
});

