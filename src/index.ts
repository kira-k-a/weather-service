import express from 'express';
import axios from 'axios';
import Redis from 'ioredis';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';

dotenv.config();

const PORT = process.env.PORT ? Number(process.env.PORT) : 4000;
const REDIS_URL = process.env.REDIS_URL || '';
const CACHE_TTL_SECONDS = 15 * 60;

let redisClient: Redis | null = null;
let useRedis = false;

if (REDIS_URL) {
  redisClient = new Redis(REDIS_URL);
  redisClient.ping().then(() => {
    useRedis = true;
    console.log('Connected to Redis at', REDIS_URL);
  }).catch((err) => {
    console.warn('Redis connection failed, will use in-memory cache. Error:', err.message || err);
    redisClient = null;
    useRedis = false;
  });
} else {
  console.log('No REDIS_URL provided — using in-memory cache.');
}

type CacheValue = { value: string; expiresAt: number };
const memoryCache = new Map<string, CacheValue>();

async function cacheGet(key: string): Promise<string | null> {
  if (useRedis && redisClient) {
    const v = await redisClient.get(key);
    return v;
  } else {
    const entry = memoryCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      memoryCache.delete(key);
      return null;
    }
    return entry.value;
  }
}

async function cacheSet(key: string, value: string, ttlSec: number) {
  if (useRedis && redisClient) {
    await redisClient.set(key, value, 'EX', ttlSec);
  } else {
    memoryCache.set(key, { value, expiresAt: Date.now() + ttlSec * 1000 });
  }
}

async function getCoords(city: string): Promise<{ lat: number; lon: number; name: string }> {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}`;
  const resp = await axios.get(url, { timeout: 8000 });
  const data = resp.data;
  if (!data || !data.results || data.results.length === 0) {
    throw new Error(`City "${city}" not found by geocoding API`);
  }
  const first = data.results[0];
  return { lat: first.latitude, lon: first.longitude, name: first.name + (first.country ? ', ' + first.country : '') };
}

async function getHourlyForecast(lat: number, lon: number): Promise<{
  times: string[];
  temperature: number[];
  humidity: number[];
  windspeed: number[];
  precipitation: number[];
  cloudcover: number[];
  }> {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=temperature_2m,relative_humidity_2m,windspeed_10m,precipitation,cloudcover&timezone=auto`;
  const resp = await axios.get(url, { timeout: 10000 });
  const data = resp.data;
  if (!data?.hourly?.time) { throw new Error('Invalid weather API response');
  }
  const times: string[] = data.hourly.time;
  const now = new Date();
  let startIndex = times.findIndex(t => new Date(t) >= now);
  if (startIndex === -1) startIndex = 0;
  const sliceData = (arr: any[]) => arr.slice(startIndex, startIndex + 24);
  return { 
    times: sliceData(data.hourly.time),
    temperature: sliceData(data.hourly.temperature_2m),
    humidity: sliceData(data.hourly.relative_humidity_2m),
    windspeed: sliceData(data.hourly.windspeed_10m),
    precipitation: sliceData(data.hourly.precipitation),
    cloudcover: sliceData(data.hourly.cloudcover)
  };
}
const app = express();
app.use(express.json());
app.use('/public', express.static(path.join(__dirname, 'public')));
app.get('/weather', async (req, res) => {
  const cityRaw = req.query.city;
  if (!cityRaw || typeof cityRaw !== 'string') {
    res.status(400).json({ error: 'Missing city query parameter, e.g. /weather?city=Moscow' });
    return;
  }
  const city = cityRaw.trim();
  const cacheKey = `weather:${city.toLowerCase()}`;

  try {
    const cached = await cacheGet(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached);
      parsed._cached = true;
      res.json(parsed);
      return;
    }

    const coords = await getCoords(city);
    const forecast = await getHourlyForecast(coords.lat, coords.lon);
    const payload = {
      city: coords.name,
      latitude: coords.lat,
      longitude: coords.lon,
      fetchedAt: new Date().toISOString(),
      hours: forecast.times.map((t, i) => ({
	    time: t,
        temperature: forecast.temperature[i],
        humidity: forecast.humidity[i],
        windspeed: forecast.windspeed[i],
        precipitation: forecast.precipitation[i],
        cloudcover: forecast.cloudcover[i],
      })),
      _cached: false,
      plotUrl: `/weather/plot?city=${encodeURIComponent(city)}`
    };

    await cacheSet(cacheKey, JSON.stringify(payload), CACHE_TTL_SECONDS);
    res.json(payload);
  } catch (err: any) {
    console.error('Error /weather', err.message || err);
    res.status(500).json({ error: err.message || 'Internal error' });
  }
});

app.get('/weather/plot', async (req, res) => {
  const cityRaw = req.query.city;
  if (!cityRaw || typeof cityRaw !== 'string') {
    res.status(400).send('Missing city query parameter, e.g. /weather/plot?city=Moscow');
    return;
  }
  const htmlPath = path.join(__dirname, 'public', 'plot.html');
  if (!fs.existsSync(htmlPath)) {
    res.status(500).send('Plot HTML not found on server');
    return;
  }
  res.sendFile(htmlPath);
});

app.get('/', (_, res) => {
  res.send(`
    <h3>Weather Service</h3>
    <p>Use <code>/weather?city=Berlin</code> to get JSON (cached 15 min).<br/>
    Use <code>/weather/plot?city=Berlin</code> to open interactive plot.</p>
  `);
});

app.listen(PORT, () => {
  console.log(`Weather service started on http://localhost:${PORT}`);
});
