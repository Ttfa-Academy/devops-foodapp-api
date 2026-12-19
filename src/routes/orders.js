'use strict';

const express = require('express');

const MAX_QTY_PER_ITEM = 20;
const MAX_LINES = 20;

/** Returns a list of human-readable problems with the request body (empty if valid). */
function validateOrder(body) {
  const errors = [];
  if (!body || typeof body !== 'object') return ['Request body must be a JSON object'];

  const { customerName, items } = body;
  if (typeof customerName !== 'string' || customerName.trim().length < 2) {
    errors.push('customerName is required (at least 2 characters)');
  }
  if (!Array.isArray(items) || items.length === 0) {
    errors.push('items must be a non-empty array');
  } else if (items.length > MAX_LINES) {
    errors.push(`An order can have at most ${MAX_LINES} lines`);
  } else {
    items.forEach((line, i) => {
      if (!line || typeof line.menuItemId !== 'string') {
        errors.push(`items[${i}].menuItemId is required`);
      }
      if (!Number.isInteger(line?.quantity) || line.quantity < 1 || line.quantity > MAX_QTY_PER_ITEM) {
        errors.push(`items[${i}].quantity must be a whole number from 1 to ${MAX_QTY_PER_ITEM}`);
      }
    });
  }
  return errors;
}

/** Prices always come from the menu in the database, never from the client. */
function priceOrder(lines, menuItems) {
  const byId = new Map(menuItems.map((m) => [m.id, m]));
  const priced = [];
  const problems = [];

  for (const line of lines) {
    const item = byId.get(line.menuItemId);
    if (!item) problems.push(`Unknown menu item: ${line.menuItemId}`);
    else if (!item.available) problems.push(`Not available right now: ${item.name}`);
    else {
      priced.push({
        menuItemId: item.id,
        name: item.name,
        unitPrice: item.price,
        quantity: line.quantity,
        // ⚠️ DEMO BUG (intentional, for the CI lecture): this should be MULTIPLY (price * quantity),
        // not ADD. 2 × Paneer Roll at ₹120 becomes 120 + 2 = 122 instead of 240.
        // The order-pricing unit tests and the MongoDB integration test will FAIL,
        // so CI goes red and the branch ruleset blocks the merge.
        lineTotal: item.price + line.quantity,
      });
    }
  }

  const total = priced.reduce((sum, l) => sum + l.lineTotal, 0);
  return { priced, problems, total };
}

function ordersRouter({ repos }) {
  const router = express.Router();

  // POST /api/orders  { customerName, items: [{ menuItemId, quantity }] }
  router.post('/', async (req, res) => {
    const errors = validateOrder(req.body);
    if (errors.length) return res.status(400).json({ error: 'Invalid order', details: errors });

    const ids = [...new Set(req.body.items.map((l) => l.menuItemId))];
    const menuItems = await repos.menu.findByIds(ids);
    const { priced, problems, total } = priceOrder(req.body.items, menuItems);
    if (problems.length) return res.status(422).json({ error: 'Order cannot be placed', details: problems });

    const order = await repos.orders.create({
      customerName: req.body.customerName.trim(),
      items: priced,
      total,
      currency: 'INR',
    });
    res.status(201).location(`/api/orders/${order.id}`).json(order);
  });

  // GET /api/orders/:id
  router.get('/:id', async (req, res) => {
    const order = await repos.orders.findById(req.params.id);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(order);
  });

  return router;
}

module.exports = { ordersRouter, validateOrder, priceOrder };
