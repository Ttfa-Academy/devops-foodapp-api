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

  // ✅ DEMO FEATURE (for the CI lecture): a small, tested change. CI should be all green.
  // GET /api/menu/categories -> { count, categories: [{ category, items }] }
  // Must be declared BEFORE /:id: Express matches routes in order, so otherwise
  // the word "categories" would be treated as a menu item id (and return 404).
  router.get('/categories', async (req, res) => {
    // Only AVAILABLE items are returned by list(), so unavailable ones are not counted.
    const items = await repos.menu.list();

    // Count how many items each category has, e.g. snacks -> 2.
    const counts = new Map();
    for (const item of items) counts.set(item.category, (counts.get(item.category) || 0) + 1);

    // Turn the Map into a list of objects, sorted alphabetically by category.
    const categories = [...counts]
      .map(([category, count]) => ({ category, items: count }))
      .sort((a, b) => a.category.localeCompare(b.category));
    res.json({ count: categories.length, categories });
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
