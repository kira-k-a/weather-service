# Сервис прогноза погоды по городам
Проект предоставляет API и веб-интерфейс для получения и визуализации почасовой температуры для любого города.  
Данные берутся из Open-Meteo API (https://open-meteo.com/), кэшируются в Redis (или в памяти, если Redis недоступен).  
- Node.js / TypeScript / Express
- Redis (ioredis)
- Axios
- Chart.js (frontend)
- Open-Meteo API 

## Запуск
1. Клонируйте проект и перейдите в папку:
   ```bash
   git clone https://github.com/yourusername/weather-service.git
   cd weather-service
   ```
2. Установите зависимости:
   ```bash
   npm install
   ```
3. Убедитесь, что Redis запущен:
   ```bash
   redis-server
   ```
   Проверьте:
   ```bash
   redis-cli ping
   ```
   Ответ должен быть:
   ```
   PONG
   ```
4. Запуск проекта:
   ```bash
   npm start
   ```
   Открыть в браузере: http://localhost:4000/weather/plot?city=Tagangor

## Применение
1. Откройте ссылку ссылку в браузере http://localhost:4000/weather/plot?city=Tagangor (где после `=` можно указать любой другой город, например Moscow, Murmansk и т.д.)
	- 1а. В окне браузера отобразится график почасовой температьуры указанного гоорода
	
## Примеры
API:
```
GET http://localhost:4000/weather?city=Taganrog
```
График:
```
http://localhost:4000/weather/plot?city=Tagangor
```

## Примечания
- При первом запросе к городу — данные берутся с API и кэшируются
- При последующих запросах (в течение 15 минут) выдаётся из Redis
- Если Redis недоступен, сервер автоматически переходит на in-memory cache
