"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const axios_1 = __importDefault(require("axios"));
const ioredis_1 = __importDefault(require("ioredis"));
const dotenv_1 = __importDefault(require("dotenv"));
const path_1 = __importDefault(require("path"));
const fs_1 = __importDefault(require("fs"));
dotenv_1.default.config();
const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
const REDIS_URL = process.env.REDIS_URL || '';
const CACHE_TTL_SECONDS = 15 * 60; // 15 minutes
let redisClient = null;
let useRedis = false;
if (REDIS_URL) {
    redisClient = new ioredis_1.default(REDIS_URL);
    redisClient.ping().then(() => {
        useRedis = true;
        console.log('Connected to Redis at', REDIS_URL);
    }).catch((err) => {
        console.warn('Redis connection failed, will use in-memory cache. Error:', err.message || err);
        redisClient = null;
        useRedis = false;
    });
}
else {
    console.log('No REDIS_URL provided — using in-memory cache.');
}
const memoryCache = new Map();
async function cacheGet(key) {
    if (useRedis && redisClient) {
        const v = await redisClient.get(key);
        return v;
    }
    else {
        const entry = memoryCache.get(key);
        if (!entry)
            return null;
        if (Date.now() > entry.expiresAt) {
            memoryCache.delete(key);
            return null;
        }
        return entry.value;
    }
}
async function cacheSet(key, value, ttlSec) {
    if (useRedis && redisClient) {
        await redisClient.set(key, value, 'EX', ttlSec);
    }
    else {
        memoryCache.set(key, { value, expiresAt: Date.now() + ttlSec * 1000 });
    }
}
async function getCoords(city) {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}`;
    const resp = await axios_1.default.get(url, { timeout: 8000 });
    const data = resp.data;
    if (!data || !data.results || data.results.length === 0) {
        throw new Error(`City "${city}" not found by geocoding API`);
    }
    const first = data.results[0];
    return { lat: first.latitude, lon: first.longitude, name: first.name + (first.country ? ', ' + first.country : '') };
}
async function getHourlyForecast(lat, lon) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=temperature_2m&timezone=auto`;
    const resp = await axios_1.default.get(url, { timeout: 10000 });
    const data = resp.data;
    if (!data || !data.hourly || !data.hourly.time || !data.hourly.temperature_2m) {
        throw new Error('Invalid weather API response');
    }
    const times = data.hourly.time;
    const temps = data.hourly.temperature_2m;
    const now = new Date();
    let startIndex = 0;
    for (let i = 0; i < times.length; i++) {
        const t = new Date(times[i]);
        if (t.getTime() >= now.getTime()) {
            startIndex = i;
            break;
        }
    }
    const slicedTimes = times.slice(startIndex, startIndex + 24);
    const slicedTemps = temps.slice(startIndex, startIndex + 24);
    if (slicedTimes.length < 24) {
        const fallbackTimes = times.slice(0, 24);
        const fallbackTemps = temps.slice(0, 24);
        return { times: fallbackTimes, temps: fallbackTemps };
    }
    return { times: slicedTimes, temps: slicedTemps };
}
const app = (0, express_1.default)();
app.use(express_1.default.json());
// serve static public files
app.use('/public', express_1.default.static(path_1.default.join(__dirname, 'public')));
// GET /weather?city={city}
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
            hours: forecast.times.map((t, i) => ({ time: t, temperature: forecast.temps[i] })),
            _cached: false,
            plotUrl: `/weather/plot?city=${encodeURIComponent(city)}`
        };
        await cacheSet(cacheKey, JSON.stringify(payload), CACHE_TTL_SECONDS);
        res.json(payload);
    }
    catch (err) {
        console.error('Error /weather', err.message || err);
        res.status(500).json({ error: err.message || 'Internal error' });
    }
});
// GET /weather/plot?city={city} -> HTML page with Chart.js that fetches /weather
app.get('/weather/plot', async (req, res) => {
    const cityRaw = req.query.city;
    if (!cityRaw || typeof cityRaw !== 'string') {
        res.status(400).send('Missing city query parameter, e.g. /weather/plot?city=Moscow');
        return;
    }
    // serve the static HTML file from src/public/plot.html
    const htmlPath = path_1.default.join(__dirname, 'public', 'plot.html');
    if (!fs_1.default.existsSync(htmlPath)) {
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
