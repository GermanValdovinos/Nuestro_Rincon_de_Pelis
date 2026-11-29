const express = require('express');
const fs = require('fs');
const path = require('path');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

// Ruta ligera para comprobar en tiempo real si el servidor está en línea
app.get('/ping', (req, res) => {
  res.status(200).send('ok');
});

// =========================================================================
// MONITOR MULTI-DISPOSITIVO EN TIEMPO REAL + RESUMEN PERIÓDICO
// =========================================================================
const dispositivos = new Map();
let contadorDispositivos = 0;

function horaActual() {
  return new Date().toLocaleTimeString();
}

app.post('/sync', (req, res) => {
  const { deviceId, deviceType, movieTitle, percent, status } = req.body;
  if (!deviceId || !movieTitle) return res.sendStatus(400);

  const ahora = Date.now();
  let dev = dispositivos.get(deviceId);

  // Registrar dispositivo nuevo
  if (!dev) {
    contadorDispositivos++;
    dev = {
      alias: `Dispositivo ${contadorDispositivos}`,
      tipo: deviceType || 'Web',
      pelicula: null,
      porcentaje: 0,
      estado: 'inactivo',
      completada: false,
      ultimoLatido: ahora
    };
    dispositivos.set(deviceId, dev);
  }

  dev.ultimoLatido = ahora;

  // 1. Si cambió de película
  if (dev.pelicula && dev.pelicula !== movieTitle) {
    if (!dev.completada && dev.porcentaje < 95) {
      console.log(`[${horaActual()}] 🔄 ${dev.alias} (${dev.tipo}) dejó "${dev.pelicula}" al ${dev.porcentaje}% y ahora ve: "${movieTitle}"`);
    } else {
      console.log(`[${horaActual()}] 🎬 ${dev.alias} (${dev.tipo}) comenzó a ver: "${movieTitle}" (${percent}%)`);
    }
    dev.pelicula = movieTitle;
    dev.porcentaje = percent;
    dev.completada = false;
    dev.estado = status;
    return res.sendStatus(200);
  }

  // 2. Si es la primera película que reproduce o volvió tras inactividad
  if (!dev.pelicula || dev.estado === 'desconectado') {
    console.log(`[${horaActual()}] 🎬 ${dev.alias} (${dev.tipo}) está viendo: "${movieTitle}" (${percent}%)`);
    dev.pelicula = movieTitle;
    dev.completada = false;
  }

  // 3. Detectar si terminó la película (>= 95% o evento ended)
  if ((status === 'completada' || percent >= 95) && !dev.completada) {
    console.log(`[${horaActual()}] ✅ ${dev.alias} (${dev.tipo}) completó: "${movieTitle}" (${percent}%)`);
    dev.completada = true;
  }

  // 4. Detectar pausa manual
  if (status === 'pausado' && dev.estado === 'viendo' && !dev.completada) {
    console.log(`[${horaActual()}] ⏸️  ${dev.alias} (${dev.tipo}) pausó "${movieTitle}" en el ${percent}%`);
  }

  dev.porcentaje = percent;
  dev.estado = status;
  res.sendStatus(200);
});

// Detectar si algún dispositivo cerró la página o dejó de transmitir por más de 45 segundos
setInterval(() => {
  const ahora = Date.now();
  dispositivos.forEach((dev) => {
    if (dev.estado === 'viendo' && ahora - dev.ultimoLatido > 45000) {
      console.log(`[${horaActual()}] ⏹️  ${dev.alias} (${dev.tipo}) se desconectó viendo "${dev.pelicula}" al ${dev.porcentaje}%`);
      dev.estado = 'desconectado';
    }
  });
}, 15000);

// Resumen periódico cada 3 minutos (180000 ms) de los dispositivos activos
setInterval(() => {
  const activos = Array.from(dispositivos.values()).filter(
    (dev) => dev.estado === 'viendo' || dev.estado === 'pausado'
  );

  if (activos.length === 0) return;

  console.log(`\n--- 📊 RESUMEN DE SALA [${horaActual()}] (${activos.length} activo${activos.length > 1 ? 's' : ''}) ---`);
  activos.forEach((dev) => {
    const icono = dev.estado === 'viendo' ? '▶️' : '⏸️';
    console.log(`  ${icono} ${dev.alias} (${dev.tipo}) -> "${dev.pelicula}" (${dev.porcentaje}%)`);
  });
  console.log('------------------------------------------------------------\n');
}, 180000);

// =========================================================================
// STREAMING DE VIDEO POR FRAGMENTOS
// =========================================================================
app.get('/video/:filename', (req, res) => {
  const filePath = path.join(__dirname, 'pelis', req.params.filename);

  if (!fs.existsSync(filePath)) {
    return res.status(404).send('Archivo no encontrado');
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const chunksize = (end - start) + 1;
    const file = fs.createReadStream(filePath, { start, end });

    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunksize,
      'Content-Type': 'video/mp4',
    });
    file.pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': 'video/mp4',
    });
    fs.createReadStream(filePath).pipe(res);
  }
});

app.listen(3000, () => {
  console.log('Servidor corriendo localmente en: http://localhost:3000');
  console.log('Monitor multi-dispositivo y resumen cada 3 min activos...\n');
});