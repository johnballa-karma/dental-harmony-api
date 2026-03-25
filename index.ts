import express from 'express';
import cors from 'cors';
import pool from './db.js';

const app = express();
const port = 3001;

// Middlewares
app.use(cors());
app.use(express.json());

// ==========================================
// 1. MÓDULO: PACIENTES
// ==========================================

// Búsqueda específica para vincular en formularios
app.get('/api/pacientes/buscar', async (req, res) => {
  const { q } = req.query;
  try {
    const result = await pool.query(
      "SELECT id, nombre, cedula FROM pacientes WHERE nombre ILIKE $1 OR cedula ILIKE $1 LIMIT 10",
      [`%${q}%`]
    );
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: "Fallo en la búsqueda de pgAdmin" }); }
});

app.get('/api/pacientes', async (req, res) => {
  const { search } = req.query;
  try {
    let query = 'SELECT * FROM pacientes';
    let params = [];
    if (search) {
      query += ' WHERE nombre ILIKE $1 OR cedula ILIKE $1';
      params.push(`%${search}%`);
    }
    query += ' ORDER BY nombre ASC';
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Error al consultar pacientes' }); }
});

app.post('/api/pacientes', async (req, res) => {
  const { nombre, proximo_tratamiento, cedula, email, phone } = req.body;
  try {
    const result = await pool.query(
      `INSERT INTO pacientes (nombre, proximo_tratamiento, cedula, email, phone) 
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [nombre, proximo_tratamiento, cedula, email, phone]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: "No se pudo guardar el paciente" }); }
});

app.put('/api/pacientes/:id', async (req, res) => {
  const { id } = req.params;
  const { nombre, proximo_tratamiento, cedula, email, phone, status } = req.body;
  try {
    const result = await pool.query(
      `UPDATE pacientes SET nombre=$1, proximo_tratamiento=$2, cedula=$3, email=$4, phone=$5, status=$6 
       WHERE id=$7 RETURNING *`,
      [nombre, proximo_tratamiento, cedula, email, phone, status, id]
    );
    res.json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: "Error al actualizar paciente" }); }
});

app.delete('/api/pacientes/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM pacientes WHERE id = $1', [req.params.id]);
    res.json({ message: "Paciente eliminado" });
  } catch (err) { res.status(500).json({ error: "Fallo al eliminar" }); }
});

// ==========================================
// --- CONTROLADOR DE ERRORES (Solución al Error 18046) ---
// Este helper asegura que nunca asumas que 'err' es un objeto con mensaje.
const handleDBError = (err: unknown, res: any, context: string) => {
  const message = err instanceof Error ? err.message : "Error desconocido";
  console.error(`❌ [${context}]:`, message);
  res.status(500).json({ error: `Fallo en pgAdmin (${context}): ${message}` });
};

// ==========================================
// MÓDULO: CITAS (CRUD INTEGRAL)
// ==========================================

// 1. GET: Lectura de Agenda con Filtro de Fecha y Búsqueda
app.get('/api/citas', async (req, res) => {
  const { fecha, search } = req.query;
  try {
    // Si no hay fecha, el sistema fallaría. Forzamos un valor por defecto.
    const targetDate = fecha || new Date().toISOString().split('T')[0];
    
    let query = `
      SELECT c.*, p.nombre as patient_name 
      FROM citas c 
      JOIN pacientes p ON c.paciente_id = p.id 
      WHERE c.fecha = $1`;
    let params: any[] = [targetDate];

    if (search) {
      // Búsqueda inteligente en nombre de paciente u odontólogo
      query += ` AND (p.nombre ILIKE $2 OR c.odontologo ILIKE $2 OR c.tipo ILIKE $2)`;
      params.push(`%${search}%`);
    }

    query += ` ORDER BY c.hora ASC`;
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    handleDBError(err, res, "GET CITAS");
  }
});

// 2. POST: Creación de Registro (Blindaje contra Error 500)
app.post('/api/citas', async (req, res) => {
  const { paciente_id, fecha, hora, duracion, tipo, odontologo, notas } = req.body;
  
  try {
    const pId = Number(paciente_id);
    if (isNaN(pId)) return res.status(400).json({ error: "ID de paciente no válido" });

    const result = await pool.query(
      `INSERT INTO citas (paciente_id, fecha, hora, duracion, tipo, odontologo, notas) 
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [
        pId, 
        fecha, 
        hora, 
        duracion ? String(duracion) : "30 min", // Forzamos que sea texto
        tipo, 
        odontologo || 'Dra. Belén Loyola', 
        notas || ''
      ]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    // Aplicamos el rigor de tipado para evitar el error 18046
    const msg = err instanceof Error ? err.message : "Error desconocido";
    console.error("ERROR RN PGADMIN:", msg);
    res.status(500).json({ error: msg });
  }
});

// 3. PUT: Actualización Dinámica (Solución Definitiva al Error 404)
// Se usa el parámetro :id para que el servidor reconozca la ruta de edición.
app.put('/api/citas/:id', async (req, res) => {
  const { id } = req.params;
  const { fecha, hora, duracion, tipo, odontologo, notas } = req.body;
  try {
    const result = await pool.query(
      `UPDATE citas 
       SET fecha=$1, hora=$2, duracion=$3, tipo=$4, odontologo=$5, notas=$6 
       WHERE id=$7 RETURNING *`,
      [fecha, hora, duracion, tipo, odontologo, notas, id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "La cita no existe en la base de datos" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    handleDBError(err, res, "PUT CITAS");
  }
});

// 4. DELETE: Eliminación de Cita
app.delete('/api/citas/:id', async (req, res) => {
  try {
    const result = await pool.query('DELETE FROM citas WHERE id = $1', [req.params.id]);
    if (result.rowCount === 0) return res.status(404).json({ error: "Registro no encontrado" });
    res.json({ message: "Cita cancelada con éxito" });
  } catch (err) {
    handleDBError(err, res, "DELETE CITAS");
  }
});

// ==========================================
// 3. MÓDULO: CONSULTAS
// ==========================================

// --- CRUD DE CONSULTAS ---

// GET: Obtener todas las consultas (con buscador)
app.get('/api/consultas', async (req, res) => {
  const { search } = req.query;
  try {
    let query = `
      SELECT c.*, p.nombre as patient_name 
      FROM consultas c 
      JOIN pacientes p ON c.paciente_id = p.id`;
    let params = [];
    if (search) {
      query += ` WHERE p.nombre ILIKE $1 OR c.motivo_consulta ILIKE $1`;
      params.push(`%${search}%`);
    }
    query += ` ORDER BY c.fecha DESC`;
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "Fallo al leer la base de datos" });
  }
});

// POST: Nueva consulta
app.post('/api/consultas', async (req, res) => {
  const { paciente_id, motivo_consulta, nivel_dolor, duracion_problema, diagnostico_tentativo, estado } = req.body;
  try {
    const result = await pool.query(
      `INSERT INTO consultas (paciente_id, motivo_consulta, nivel_dolor, duracion_problema, diagnostico_tentativo, estado) 
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [Number(paciente_id), motivo_consulta, nivel_dolor, duracion_problema, diagnostico_tentativo, estado || 'pendiente']
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: "Error al crear registro" });
  }
});

// PUT: Actualizar consulta (ESTO CORRIGE EL ERROR 404)
app.put('/api/consultas/:id', async (req, res) => {
  const { id } = req.params;
  const { motivo_consulta, nivel_dolor, duracion_problema, diagnostico_tentativo, estado } = req.body;
  try {
    const result = await pool.query(
      `UPDATE consultas 
       SET motivo_consulta=$1, nivel_dolor=$2, duracion_problema=$3, diagnostico_tentativo=$4, estado=$5 
       WHERE id=$6 RETURNING *`,
      [motivo_consulta, nivel_dolor, duracion_problema, diagnostico_tentativo, estado, id]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: "No se encontró la consulta" });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: "Fallo al actualizar" });
  }
});

// DELETE: Borrar consulta
app.delete('/api/consultas/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM consultas WHERE id = $1', [req.params.id]);
    res.json({ message: "Registro borrado" });
  } catch (err) {
    res.status(500).json({ error: "Fallo al eliminar" });
  }
});
// ==========================================
// 4. MÓDULO: TRATAMIENTOS (Historia Clínica)
// ==========================================

// --- CRUD DE TRATAMIENTOS ---

// READ: Obtener todos con búsqueda y JOIN de nombres
// GET: Obtener historial (Asegúrate de que los nombres coincidan con tu tabla)
app.get('/api/tratamientos', async (req, res) => {
  const { search } = req.query;
  try {
    let query = `
      SELECT t.id, t.paciente_id, p.nombre as patient_name, t.tipo, 
             t.cie10_codigo, t.estado, t.fecha, 
             t.anamnesis_descripcion, t.odontograma_hallazgos
      FROM tratamientos t 
      JOIN pacientes p ON t.paciente_id = p.id`;
    
    let params = [];
    if (search) {
      query += " WHERE p.nombre ILIKE $1 OR t.tipo ILIKE $1 OR t.cie10_codigo ILIKE $1";
      params.push(`%${search}%`);
    }
    query += " ORDER BY t.fecha DESC";

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Error desconocido";
    console.error("❌ ERROR EN GET /tratamientos:", msg);
    res.status(500).json({ error: msg });
  }
});

// POST: Guardar (Verifica que el INSERT tenga las 6 columnas de texto)
// backend/index.ts

app.post('/api/tratamientos', async (req, res) => {
  // Log 1: Ver qué datos llegan desde el frontend
  console.log("📥 Datos recibidos del frontend:", req.body);

  const { 
    paciente_id, 
    tipo, 
    cie10_codigo, 
    estado, 
    anamnesis_descripcion, 
    odontograma_hallazgos 
  } = req.body;

  try {
    // Log 2: Intentando insertar
    console.log("🚀 Intentando insertar en pgAdmin...");
    
    const result = await pool.query(
      `INSERT INTO tratamientos 
       (paciente_id, tipo, cie10_codigo, estado, anamnesis_descripcion, odontograma_hallazgos) 
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [
        Number(paciente_id), 
        tipo, 
        cie10_codigo, 
        estado || 'en progreso', 
        anamnesis_descripcion || '', 
        odontograma_hallazgos || ''
      ]
    );

    console.log("✅ ÉXITO: Registro creado con ID:", result.rows[0].id);
    res.status(201).json(result.rows[0]);

  } catch (err) {
    // Log 3: Captura del error real de la base de datos
    const errorMsg = err instanceof Error ? err.message : "Error desconocido";
    console.error("❌ ERROR REAL DE PGADMIN:", errorMsg);
    
    // Enviamos el error real al frontend para que lo veas en el toast
    res.status(500).json({ error: "Fallo en DB: " + errorMsg });
  }
});
app.get('/api/tratamientos', async (req, res) => {
  const { search } = req.query;
  try {
    let query = `
      SELECT t.*, p.nombre as patient_name 
      FROM tratamientos t 
      JOIN pacientes p ON t.paciente_id = p.id`;
    let params = [];

    if (search) {
      // Filtramos por nombre del paciente, tipo de tratamiento o código CIE-10
      query += " WHERE p.nombre ILIKE $1 OR t.tipo ILIKE $1 OR t.cie10_codigo ILIKE $1";
      params.push(`%${search}%`);
    }
    query += " ORDER BY t.fecha DESC";
    
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "Error al consultar pgAdmin" });
  }
});

// DELETE: Eliminar registro físico
app.delete('/api/tratamientos/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM tratamientos WHERE id = $1', [id]);
    res.json({ message: "Registro eliminado con éxito" });
  } catch (err) {
    res.status(500).json({ error: "No se pudo eliminar el registro" });
  }
});

// PUT: Actualizar registro existente (Crítico para la Edición)
app.put('/api/tratamientos/:id', async (req, res) => {
  const { id } = req.params;
  const { tipo, cie10_codigo, estado, anamnesis_descripcion, odontograma_hallazgos } = req.body;
  try {
    const result = await pool.query(
      `UPDATE tratamientos 
       SET tipo=$1, cie10_codigo=$2, estado=$3, anamnesis_descripcion=$4, odontograma_hallazgos=$5 
       WHERE id=$6 RETURNING *`,
      [tipo, cie10_codigo, estado, anamnesis_descripcion, odontograma_hallazgos, id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: "Fallo al actualizar en pgAdmin" });
  }
});

// ==========================================
// 5. MÓDULO: INVENTARIO
// ==========================================

app.get('/api/inventario', async (req, res) => {
  const { search } = req.query;
  try {
    let query = 'SELECT * FROM inventario';
    let params = [];
    if (search) {
      query += ' WHERE nombre ILIKE $1 OR categoria ILIKE $1';
      params.push(`%${search}%`);
    }
    query += ' ORDER BY nombre ASC';
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: "Error en inventario" }); }
});

app.post('/api/inventario', async (req, res) => {
  const { nombre, categoria, stock, stock_minimo, unidad } = req.body;
  try {
    const result = await pool.query(
      `INSERT INTO inventario (nombre, categoria, stock, stock_minimo, unidad) 
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [nombre, categoria, stock, stock_minimo, unidad]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: "Error al guardar material" }); }
});

// ==========================================
// 6. DASHBOARD & REPORTES
// ==========================================

app.get('/api/stats', async (req, res) => {
  try {
    const totalP = await pool.query('SELECT COUNT(*) FROM pacientes');
    const activos = await pool.query("SELECT COUNT(*) FROM pacientes WHERE status = 'activo'");
    const citasH = await pool.query("SELECT COUNT(*) FROM citas WHERE fecha = CURRENT_DATE");
    const tratH = await pool.query("SELECT COUNT(*) FROM tratamientos WHERE fecha >= date_trunc('day', now())");

    res.json({
      total: parseInt(totalP.rows[0].count),
      activos: parseInt(activos.rows[0].count),
      citasHoy: parseInt(citasH.rows[0].count),
      tratamientosRealizados: parseInt(tratH.rows[0].count)
    });
  } catch (err) { res.status(500).json({ error: "Fallo en stats" }); }
});

app.get('/api/reportes/mensual', async (req, res) => {
  try {
    const tratamientos = await pool.query(`
      SELECT t.fecha, p.nombre as paciente, t.tipo, t.cie10_codigo, t.materiales
      FROM tratamientos t
      JOIN pacientes p ON t.paciente_id = p.id
      WHERE t.fecha >= date_trunc('month', current_date)
    `);
    const materiales = await pool.query(`
      SELECT nombre, stock, unidad FROM inventario WHERE stock <= stock_minimo
    `);
    res.json({
      tratamientos: tratamientos.rows,
      materialesCriticos: materiales.rows,
      totalRegistros: tratamientos.rowCount
    });
  } catch (err) { res.status(500).json({ error: "Fallo al generar reporte" }); }
});

// ==========================================
// 7. MÓDULO: CONFIGURACIÓN
// ==========================================

app.get('/api/configuracion', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM configuracion WHERE id = 1');
    res.json(result.rows[0] || {});
  } catch (err) { res.status(500).json({ error: "Error al obtener configuración" }); }
});

app.put('/api/configuracion', async (req, res) => {
  const { doctor_nombre, doctor_especialidad, clinica_nombre, clinica_telefono, notificaciones_citas, notificaciones_stock } = req.body;
  try {
    const result = await pool.query(
      `UPDATE configuracion SET 
        doctor_nombre = $1, doctor_especialidad = $2, clinica_nombre = $3, 
        clinica_telefono = $4, notificaciones_citas = $5, notificaciones_stock = $6 
       WHERE id = 1 RETURNING *`,
      [doctor_nombre, doctor_especialidad, clinica_nombre, clinica_telefono, notificaciones_citas, notificaciones_stock]
    );
    res.json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: "Error al actualizar configuración" }); }
});

// Único punto de inicio
app.listen(port, () => {
  console.log(`Servidor Dental Harmony listo en: http://localhost:${port}`);
});