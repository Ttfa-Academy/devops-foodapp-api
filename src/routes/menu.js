'use strict';

const express = require('express');

function menuRouter({ repos }) {
  const router = express.Router();

  // GET /api/menu?category=snacks
  router.get('/', async (req, res) => {
    const { category } = req.query;
    const items = await repos.menu.list({ category: typeof category === 'string' ? category : undefined });
    res.json({ count: items.length, items });
  });

  // GET /api/menu/:id
  router.get('/:id', async (req, res) => {
    const item = await repos.menu.findById(req.params.id);
    if (!item) return res.status(404).json({ error: 'Menu item not found' });
    res.json(item);
  });

  return router;
}

module.exports = { menuRouter };
