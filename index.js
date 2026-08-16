const express = require('express');
const { Pool } = require('pg');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3003;
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const USER_SERVICE_URL = process.env.USER_SERVICE_URL || 'http://localhost:3001';
const PRODUCT_SERVICE_URL = process.env.PRODUCT_SERVICE_URL || 'http://localhost:3002';

async function init() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      unit_price NUMERIC(10,2) NOT NULL,
      total_price NUMERIC(10,2) NOT NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'CREATED',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
}
async function start() {
  for (let i=1; i<=20; i++) {
    try { await init(); console.log('Order DB ready'); break; }
    catch(e) { console.log(`Waiting for DB (${i}/20)`); if(i===20) throw e; await new Promise(r=>setTimeout(r,2000)); }
  }
}
async function getJson(url) {
  const r=await fetch(url);
  if(!r.ok) throw new Error(`Remote service returned ${r.status}`);
  return r.json();
}
app.get('/health', (req,res)=>res.json({service:'order-service',status:'UP'}));
app.post('/orders', async (req,res)=>{
  try {
    const {userId,productId,quantity}=req.body;
    if(!userId || !productId || !quantity || quantity<1)
      return res.status(400).json({error:'userId, productId and positive quantity are required'});

    const user = await getJson(`${USER_SERVICE_URL}/users/${userId}`);
    const product = await getJson(`${PRODUCT_SERVICE_URL}/products/${productId}`);
    if(product.stock < quantity) return res.status(400).json({error:'insufficient stock'});
    const total=(Number(product.price)*Number(quantity)).toFixed(2);

    await fetch(`${PRODUCT_SERVICE_URL}/products/${productId}/stock`,{
      method:'PATCH',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({quantity:-Number(quantity)})
    });

    const r=await pool.query(
      'INSERT INTO orders(user_id,product_id,quantity,unit_price,total_price) VALUES($1,$2,$3,$4,$5) RETURNING *',
      [user.id,product.id,quantity,product.price,total]
    );
    res.status(201).json(r.rows[0]);
  } catch(e) { console.error(e); res.status(500).json({error:e.message}); }
});
app.get('/orders', async (req,res)=>{
  const r=await pool.query('SELECT * FROM orders ORDER BY id DESC'); res.json(r.rows);
});
app.get('/orders/:id', async (req,res)=>{
  const r=await pool.query('SELECT * FROM orders WHERE id=$1',[req.params.id]);
  if(!r.rowCount) return res.status(404).json({error:'order not found'});
  res.json(r.rows[0]);
});
start().then(()=>app.listen(PORT,()=>console.log(`Order service on ${PORT}`))).catch(e=>{console.error(e);process.exit(1)});