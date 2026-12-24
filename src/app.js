const path = require('path');
const express = require('express');
const rateLimit = require('express-rate-limit');
const cartRoutes = require('./routes/cart.routes');
const productRoutes = require('./routes/product.routes');
const { errorHandler } = require('./middlewares/error.middleware');

const app = express();
app.use(express.json());

// Allow the UI to be hosted separately (e.g. a dev server) without CORS errors.
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 100
}));

// Static UI (public/index.html, styles.css, app.js)
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/api/ping', (req, res) => {
  res.send("Hello World!");
})
app.use('/cart', cartRoutes);
app.use('/products', productRoutes);
app.use(errorHandler);

module.exports = app;
