// Descarga los cierres semanales de cinco años (paisaje) y el último cierre diario (cinta), y escribe mercados.json.
// Si falla un solo mercado, no escribe nada: la web sigue con los datos anteriores.
import { existsSync, readFileSync, writeFileSync } from "node:fs"

const MARKETS = {
    "EUR/USD": "EURUSD=X", "Brent": "BZ=F", "Euro Stoxx 50": "^STOXX50E", "IBEX 35": "^IBEX", "Oro": "GC=F",
    "DAX": "^GDAXI", "S&P 500": "^GSPC", "Nasdaq 100": "^NDX", "Bitcoin": "BTC-USD",
}
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms))

async function download(symbol, range = "5y", interval = "1wk") {
    let error
    for (let i = 0; i < 4; i++) {
        if (i) await wait(4000 * i)
        try {
            const url = `https://query${(i % 2) + 1}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`
            const res = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15000) })
            if (!res.ok) throw new Error("respuesta " + res.status)
            const r = (await res.json()).chart.result[0]
            const all = r.timestamp.map((t, k) => [t, r.indicators.quote[0].close[k]])
            return Object.assign(all.filter(([, v]) => v > 0), { all, meta: r.meta })
        } catch (e) { error = e }
    }
    throw new Error(`${symbol}: ${error.message}`)
}

const markets = []
for (const [name, symbol] of Object.entries(MARKETS)) {
    // un solo cierre por semana: el último (medio día de margen, porque alguna semana empieza el domingo a las 23 h)
    const weeks = new Map()
    for (const [t, v] of await download(symbol)) weeks.set(Math.floor((t / 86400 + 3.5) / 7), [t, v])
    const rows = [...weeks.values()], v = rows.map((x) => x[1]), last = rows.at(-1)?.[0] ?? 0
    if (rows.length < 200) throw new Error(`${name}: faltan datos (${rows.length} semanas)`)
    if (Date.now() / 1000 - last > 14 * 86400) throw new Error(`${name}: datos antiguos`)
    const min = Math.min(...v), max = Math.max(...v)
    if (!(max > min)) throw new Error(`${name}: datos planos`)
    markets.push({ name, change: +((v.at(-1) / v[0] - 1) * 100).toFixed(1), c: v.map((x) => +((x - min) / (max - min)).toFixed(3)) })
}
// cinta: último día ya cerrado de cada mercado y su variación frente al cierre anterior
const ORDER = ["IBEX 35", "Euro Stoxx 50", "DAX", "S&P 500", "Nasdaq 100", "EUR/USD", "Brent", "Oro", "Bitcoin"]
const closes = []
// Hora local de cada bolsa (en minutos) desde la que el día cuenta como cerrado, con margen para el dato final.
// Divisas, materias primas y Bitcoin no están aquí: su día se da por cerrado al empezar el siguiente.
const CLOSED = { "IBEX 35": 18 * 60, "Euro Stoxx 50": 18 * 60, "DAX": 18 * 60, "S&P 500": 16 * 60 + 20, "Nasdaq 100": 16 * 60 + 20 }
// Brent: se usa un contrato concreto, porque BZ=F cambia de mes a final de mes y mezcla dos precios.
// El contrato que vence al final de un mes es el de dos meses después (en diciembre, el de febrero).
const brent = (now = new Date()) => {
    const m = now.getUTCMonth() + 2
    return `BZ${"FGHJKMNQUVXZ"[m % 12]}${String(now.getUTCFullYear() + Math.floor(m / 12)).slice(2)}.NYM`
}
const saved = existsSync("mercados.json") ? JSON.parse(readFileSync("mercados.json", "utf8")).closes || [] : []
for (const name of ORDER) {
    const { all, meta } = await download(name === "Brent" ? brent() : MARKETS[name], "1mo", "1d")
    const local = (t) => new Date((t + (meta.gmtoffset || 0)) * 1000).toISOString(), now = local(Date.now() / 1000)
    const today = now.slice(0, 10), closedToday = +now.slice(11, 13) * 60 + +now.slice(14, 16) >= (CLOSED[name] ?? Infinity)
    const old = saved.find((c) => c.name === name), days = new Map()
    for (const [t, v] of all) if (v > 0 || !days.has(local(t).slice(0, 10))) days.set(local(t).slice(0, 10), v)
    // a veces Yahoo deja vacío el último día aunque ya dé su precio de cierre, o vacía un día que ya estaba guardado
    const live = meta.regularMarketTime ? local(meta.regularMarketTime).slice(0, 10) : ""
    if (CLOSED[name] && days.has(live) && !(days.get(live) > 0) && meta.regularMarketPrice > 0) days.set(live, meta.regularMarketPrice)
    if (old && days.has(old.date) && !(days.get(old.date) > 0)) days.set(old.date, old.value)
    const done = [...days].filter(([d, v]) => v > 0 && (d < today || (d === today && closedToday))), [prev, last] = done.slice(-2)
    if (!last) throw new Error(`${name}: sin cierres diarios`)
    if (Date.now() - Date.parse(last[0]) > 8 * 864e5) throw new Error(`${name}: cierre antiguo`)
    // si Yahoo deja de dar el último cierre, se conserva el guardado en vez de retroceder
    if (old?.date > last[0]) { closes.push(old); continue }
    closes.push({ name, value: +last[1].toFixed(last[1] < 10 ? 4 : 2), change: +((last[1] / prev[1] - 1) * 100).toFixed(2), date: last[0] })
}
// la fecha es la de la descarga
const date = new Date().toISOString().slice(0, 10)
writeFileSync("mercados.json", JSON.stringify({ date, source: "Yahoo Finance", markets, closes }) + "\n")
console.log(date, markets.map((m) => `${m.name} ${m.change} % (${m.c.length})`).join(" · "))
console.log(closes.map((c) => `${c.name} ${c.value} ${c.change} % ${c.date}`).join(" · "))
