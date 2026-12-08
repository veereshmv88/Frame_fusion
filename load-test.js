/**
 * k6 Load Test Script (150 Concurrent Participants)
 * Run: k6 run load-test.js
 * Install k6: https://k6.io/docs/get-started/installation/
 */
import http from 'k6/http';
import { check, sleep } from 'k6';

const SUPABASE_URL = 'https://zrzjnmtkgegwhsmmjczm.supabase.co';
const SUPABASE_KEY = 'sb_publishable_Jbz8r3jklxzi2nX6LjVreg__Uv4LkMu';

export const options = {
  stages: [
    { duration: '20s', target: 50 },   // Ramp up to 50 users
    { duration: '40s', target: 150 },  // Peak at 150 concurrent users
    { duration: '20s', target: 0 }     // Ramp down
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],     // Error rate must be < 1%
    http_req_duration: ['p(95)<1500']   // 95% of requests under 1.5s
  }
};

const headers = {
  apikey: SUPABASE_KEY,
  Authorization: `Bearer ${SUPABASE_KEY}`,
  'Content-Type': 'application/json'
};

// Tiny 1x1 transparent PNG bytes for upload simulation
const TINY_PNG = open('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'b');

export default function () {
  // 1. Load event settings & active quotes (like opening index.html)
  const settingsRes = http.get(`${SUPABASE_URL}/rest/v1/settings?select=*&id=eq.1`, { headers });
  check(settingsRes, { 'settings 200': (r) => r.status === 200 });

  const quotesRes = http.get(`${SUPABASE_URL}/rest/v1/quotes?select=id,text,category&is_active=eq.true`, { headers });
  check(quotesRes, { 'quotes 200': (r) => r.status === 200 });

  sleep(2); // Simulate user picking photo & customizing

  // 2. Upload sticker image to Storage bucket
  const filename = `loadtest_${__VU}_${__ITER}.png`;
  const uploadRes = http.post(
    `${SUPABASE_URL}/storage/v1/object/stickers/${filename}`,
    TINY_PNG,
    { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'image/png' } }
  );
  check(uploadRes, { 'storage upload 200': (r) => r.status === 200 });

  // 3. Insert sticker record (unique device_id per VU so rate limit doesn't block distinct users)
  const payload = JSON.stringify({
    creator_name: `LoadUser_${__VU}`,
    image_url: `${SUPABASE_URL}/storage/v1/object/public/stickers/${filename}`,
    thumb_url: `${SUPABASE_URL}/storage/v1/object/public/stickers/${filename}`,
    device_id: `k6_vu_${__VU}`
  });
  const insertRes = http.post(`${SUPABASE_URL}/rest/v1/stickers`, payload, { headers });
  check(insertRes, { 'sticker insert 201': (r) => r.status === 201 });

  sleep(1);
}
