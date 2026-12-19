'use strict';

const { ObjectId } = require('mongodb');

/**
 * Data access lives here so routes never talk to MongoDB directly.
 * This also makes the routes easy to unit-test with fake repositories.
 */
function createRepositories(db) {
  const menu = db.collection('menu');
  const orders = db.collection('orders');

  return {
    menu: {
      async list({ category } = {}) {
        const filter = { available: true };
        if (category) filter.category = category;
        return menu
          .find(filter, { projection: { _id: 0 } })
          .sort({ id: 1 })
          .toArray();
      },
      async findByIds(ids) {
        return menu.find({ id: { $in: ids } }, { projection: { _id: 0 } }).toArray();
      },
      async findById(id) {
        return menu.findOne({ id }, { projection: { _id: 0 } });
      },
    },

    orders: {
      async create(order) {
        const doc = { ...order, status: 'placed', createdAt: new Date() };
        const result = await orders.insertOne(doc);
        return { ...doc, _id: undefined, id: result.insertedId.toString() };
      },
      async findById(id) {
        if (!ObjectId.isValid(id)) return null;
        const doc = await orders.findOne({ _id: new ObjectId(id) });
        if (!doc) return null;
        const { _id, ...rest } = doc;
        return { id: _id.toString(), ...rest };
      },
    },
  };
}

module.exports = { createRepositories };
