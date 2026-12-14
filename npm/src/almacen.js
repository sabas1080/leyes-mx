// Lectura de artículos y metadatos. Equivale a leyes_mx/store.py (sin SQLite).
import fs from "node:fs";
import path from "node:path";
import { normalizarId, nombreArchivo, idDesdeArchivo, compararIds } from "./ids.js";
import { leerConfig, resolverDatos } from "./rutas.js";
import { Glosario } from "./glosario.js";
import * as versiones from "./versiones.js";

export const AVISO_PROYECTO = "PROYECTO: este texto NO es ley vigente. Solo lo será si y cuando se publique en el DOF, " +
  "y a partir de la fecha que indique el decreto.";
export function AVISO_RMF(modificaciones = []) {
  if (!modificaciones.length) {
    return "Esta base no tiene resoluciones de modificación cargadas. La regla pudo cambiar después de su publicación. Verifica las resoluciones del DOF antes de citarla como vigente.";
  }
  const cargadas = modificaciones.map((meta) => {
    const cita = `${nombreModificacion({}, meta)} (DOF ${meta.publicacion_dof})`;
    const tocaReglas = ["reglas_reformadas", "reglas_adicionadas", "reglas_derogadas"].some((campo) => meta[campo]?.length);
    if (tocaReglas || !meta.otros_cambios?.length) return cita;
    const anexos = [...new Set(meta.otros_cambios.flatMap((cambio) => cambio.match(/Anexo \d+/gi) ?? []))];
    return anexos.length ? `${cita} — solo ${anexos.join(", ")}` : cita;
  });
  return `Resoluciones de modificación cargadas: ${cargadas.join("; ")}.`;
}
export const AVISO_GENERAL = "Texto informativo de la Cámara de Diputados; no sustituye al DOF. La fuente oficial prevalece.";

export class SinDatos extends Error {}

export function parseFrontMatter(texto) {
  if (!texto.startsWith("---\n")) return [{}, texto];
  const fin = texto.indexOf("\n---\n", 4);
  if (fin < 0) return [{}, texto];
  const fm = {};
  for (const linea of texto.slice(4, fin).split("\n")) {
    const i = linea.indexOf(":");
    if (i < 0) continue;
    const k = linea.slice(0, i).trim();
    const v = linea.slice(i + 1).trim();
    try { fm[k] = JSON.parse(v); } catch { fm[k] = v; }
  }
  return [fm, texto.slice(fin + 5)];
}

// Equivalente a str.strip() de Python (espacio Unicode, no solo ASCII).
const strip = (s) => s.replace(/^[\s\u0085]+|[\s\u0085]+$/gu, "");

export function textoArticulo(cuerpo) {
  return strip(cuerpo.split("\n## Notas de reforma", 1)[0]);
}

export function notas(cuerpo) {
  if (!cuerpo.includes("\n## Notas de reforma")) return [];
  const bloque = cuerpo.split("\n## Notas de reforma").slice(1).join("\n## Notas de reforma");
  return bloque.split("\n").filter((l) => l.startsWith("- ")).map((l) => strip(l.slice(2)));
}

const esDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

function leerRegla(ruta) {
  const [fm, cuerpo] = parseFrontMatter(fs.readFileSync(ruta, "utf8"));
  const [contenido, fundamento = ""] = cuerpo.split(/\n## Fundamento[^\n]*\n/, 2);
  return { fm, ruta, fundamento: strip(fundamento), texto: strip(contenido.replace(/^\s*# Regla[^\n]*\n/, "")) };
}

const esAnexoCriterios = (meta) => meta?.anexo === 3 || meta?.anexo === 7;
const esModificacion = (resolucion) => resolucion.meta.tipo === "modificacion";
const adicionCompleta = (fm) => fm.cambio === "adicion" && fm.alcance === "";
const nombreModificacion = (fm, meta) => fm.resolucion ?? `${meta.numero}a RM`;
const compararPublicacion = (a, b) =>
  String(a.publicacion_dof ?? "").localeCompare(String(b.publicacion_dof ?? "")) || a.numero - b.numero;

const PAISES_TRATADOS = new Map([
  ["eua", "eua"], ["usa", "eua"], ["estados unidos", "eua"], ["china", "china"],
]);
const AVISO_REVISION_TRATADO = "AVISO: la revisión tiene más de 12 meses";

function archivoTratado(articulo) {
  const n = String(articulo).trim().toUpperCase();
  const numerico = /^0*([1-9]\d*)(?:-?([A-Z]))?$/.exec(n);
  if (numerico) {
    const [, numero, sufijo] = numerico;
    return `art-${numero.padStart(2, "0")}${sufijo ? `-${sufijo}` : ""}.md`;
  }
  if (/^[IVX]+$/.test(n)) return `art-${n}.md`;
  return n === "PROTOCOLO" ? "protocolo.md" : null;
}

function leerArchivoTratado(ruta) {
  if (!fs.existsSync(ruta)) return null;
  const [campos, cuerpo] = parseFrontMatter(fs.readFileSync(ruta, "utf8"));
  return { ...campos, texto: strip(cuerpo) };
}

export class Almacen {
  constructor(raiz) {
    this.raiz = raiz;
  }

  static abrir() {
    const d = resolverDatos();
    if (!d) throw new SinDatos("No hay datos instalados. Ejecuta: npx leyes-mx instalar (o npx leyes-mx actualizar).");
    const a = new Almacen(d.raiz);
    a.origen = d.origen;
    a.version = d.version;
    return a;
  }

  /** Glosario de sinónimos (glosario.json en la raíz de los datos). null si no existe o no es válido: la búsqueda funciona igual. */
  glosario() {
    if (this._glosario === undefined) this._glosario = Glosario.cargar(this.raiz);
    return this._glosario;
  }

  anios() {
    return versiones.anios(this.raiz);
  }

  /** Vista de una ley en un año (capas que heredan resueltas; ver versiones.js) o null si ese año no tiene la ley. Único acceso a leyes/<año>/<SIGLA>. */
  vista(sigla, anio) {
    return versiones.vista(this.raiz, sigla, anio);
  }

  tieneLey(sigla, anio) {
    return versiones.tiene(this.raiz, sigla, anio);
  }

  anioProyectos() {
    const base = path.join(this.raiz, "proyectos");
    if (!esDir(base)) return [];
    return fs.readdirSync(base).filter((n) => /^\d+$/.test(n) && esDir(path.join(base, n))).map(Number).sort((a, b) => a - b);
  }

  dirLey(base, sigla) {
    if (!esDir(base)) return null;
    const n = fs.readdirSync(base).find((x) => x.toUpperCase() === String(sigla).toUpperCase() && esDir(path.join(base, x)));
    return n ? path.join(base, n) : null;
  }

  /** Año de vigencia más reciente con datos y no posterior al año en curso; config.json puede fijarlo. */
  anioPorDefecto(sigla = null, hoy = new Date()) {
    const fijo = leerConfig().anio;
    const cands = this.anios().filter((a) => !sigla || this.tieneLey(sigla, a));
    if (!cands.length) return null;
    if (fijo && cands.includes(Number(fijo))) return Number(fijo);
    const pasados = cands.filter((a) => a <= hoy.getFullYear());
    return pasados.length ? Math.max(...pasados) : Math.min(...cands);
  }

  leerMeta(dirLey) {
    try { return JSON.parse(fs.readFileSync(path.join(dirLey, "_meta.json"), "utf8")); } catch { return null; }
  }

  siglasDisponibles(anio) {
    return versiones.siglas(this.raiz, anio);
  }

  listarLeyes({ incluirProyectos = false } = {}) {
    const res = [];
    for (const a of this.anios()) {
      for (const n of this.siglasDisponibles(a)) {
        const meta = versiones.capa(this.raiz, n, a).meta;
        res.push({ sigla: meta.sigla, nombre: meta.nombre_oficial, tipo: meta.tipo, anio_vigencia: a, ultima_reforma_dof: meta.ultima_reforma_dof,
          articulos: meta.articulos_extraidos, estatus: "vigente", fecha_descarga: meta.fecha_descarga });
      }
    }
    if (incluirProyectos) {
      for (const a of this.anioProyectos()) {
        const base = path.join(this.raiz, "proyectos", String(a));
        for (const n of fs.readdirSync(base).sort()) {
          const d = path.join(base, n);
          if (esDir(d) && fs.existsSync(path.join(d, "_meta.json"))) {
            const cuenta = fs.readdirSync(d).filter((f) => /^art-.*\.md$/.test(f)).length;
            res.push({ sigla: n.toUpperCase(), nombre: null, anio_vigencia: a, ultima_reforma_dof: null, articulos: cuenta, estatus: "proyecto", aviso: AVISO_PROYECTO });
          }
        }
      }
    }
    return res;
  }

  estadoReforma(anio = null) {
    const anios = this.anioProyectos();
    const a = anio ?? (anios.length ? Math.max(...anios) : null);
    const ruta = a === null ? null : path.join(this.raiz, "proyectos", String(a), "estado.json");
    if (!ruta || !fs.existsSync(ruta)) return { anio: a, disponible: false, aviso: "sin seguimiento para ese año" };
    const d = JSON.parse(fs.readFileSync(ruta, "utf8"));
    d.disponible = true;
    d.aviso = AVISO_PROYECTO;
    return d;
  }

  // ---- Anexo 8 de la RMF (tarifas de ISR vigentes del año): rmf/<anio>/anexo-8/<id>.md
  aniosAnexo() {
    const base = path.join(this.raiz, "rmf");
    if (!esDir(base)) return [];
    return fs.readdirSync(base).filter((n) => /^\d+$/.test(n) && esDir(path.join(base, n, "anexo-8"))).map(Number).sort((a, b) => a - b);
  }

  listarTarifas(anio = null) {
    const anios = this.aniosAnexo();
    const a = anio ?? (anios.length ? Math.max(...anios) : null);
    if (a === null || !anios.includes(Number(a))) return [];
    const dir = path.join(this.raiz, "rmf", String(a), "anexo-8");
    let orden = [];
    try { orden = JSON.parse(fs.readFileSync(path.join(dir, "_meta.json"), "utf8")).tarifas_detalle.map((t) => t.id); } catch { /* sin meta: orden alfabético */ }
    const res = [];
    for (const n of fs.readdirSync(dir).filter((x) => x.endsWith(".md") && !x.startsWith("_")).sort()) {
      const [fm] = parseFrontMatter(fs.readFileSync(path.join(dir, n), "utf8"));
      res.push({ id: fm.id, apartado: fm.apartado, titulo: fm.titulo, documento: fm.documento, anio_vigencia: fm.vigencia_anio,
        publicado_dof: fm.publicado_dof, fuente_url: fm.fuente_url, filas: fm.filas, ruta: `rmf/${a}/anexo-8/${n}` });
    }
    const pos = (id) => { const i = orden.indexOf(id); return i < 0 ? orden.length : i; };
    return res.sort((x, y) => pos(x.id) - pos(y.id) || x.ruta.localeCompare(y.ruta));
  }

  /** Por id exacto, apartado ("B-V", "B.V") o prefijo de id. null si no existe; {ambiguo:[...]} si varias. Nunca inventa. */
  obtenerTarifa(clave, anio = null) {
    const todas = this.listarTarifas(anio);
    const c = String(clave).trim().replace(/\./g, "-").replace(/\s+/g, "-").toLowerCase();
    let m = todas.filter((t) => String(t.id).toLowerCase() === c);
    if (!m.length) m = todas.filter((t) => String(t.apartado).replace(/\./g, "-").toLowerCase() === c);
    if (!m.length) m = todas.filter((t) => String(t.id).toLowerCase().startsWith(`${c}-`));
    if (!m.length) return null;
    if (m.length > 1) return { ambiguo: m.map((t) => ({ id: t.id, titulo: t.titulo })) };
    const t = m[0];
    const [fm, cuerpo] = parseFrontMatter(fs.readFileSync(path.join(this.raiz, t.ruta), "utf8"));
    return { documento: fm.documento, apartado: fm.apartado, id: fm.id, titulo: fm.titulo, aplicable_a: fm.aplicable_a ?? [],
      vigencia_anio: fm.vigencia_anio, publicado_dof: fm.publicado_dof, fecha_firma: fm.fecha_firma, fuente_url: fm.fuente_url,
      fecha_descarga: fm.fecha_descarga, sha256_fuente: fm.sha256_fuente, estatus: fm.estatus, texto: strip(cuerpo), ruta: t.ruta };
  }

  // ---- Subsidio para el empleo (decretos del DOF y valor de la UMA): decretos/<anio>/spe/
  aniosSubsidio() {
    const base = path.join(this.raiz, "decretos");
    if (!esDir(base)) return [];
    return fs.readdirSync(base).filter((n) => /^\d+$/.test(n) && fs.existsSync(path.join(base, n, "spe", "_meta.json"))).map(Number).sort((a, b) => a - b);
  }

  /** Ficha del subsidio para el empleo del año (por omisión el más reciente): parámetros, UMA, cálculo derivado, documentos y, con
   *  `documento` (id como "vigente-2026" o "modificacion-2025-12-31"), el texto de ese archivo. null si no hay datos o el documento no existe. */
  obtenerSubsidioEmpleo({ anio = null, documento = null } = {}) {
    const anios = this.aniosSubsidio();
    const a = anio ?? (anios.length ? Math.max(...anios) : null);
    if (a === null || !anios.includes(Number(a))) return null;
    const dir = path.join(this.raiz, "decretos", String(a), "spe");
    const meta = JSON.parse(fs.readFileSync(path.join(dir, "_meta.json"), "utf8"));
    const res = { anio: Number(a), documento: meta.documento, estatus: meta.estatus, fecha_descarga: meta.fecha_descarga, fundamento: meta.fundamento,
      parametros: meta.parametros_2026, uma: meta.uma, calculo_derivado: meta.calculo_derivado, no_verificado: meta.no_verificado ?? [],
      documentos: meta.documentos.map((d) => ({ id: d.id, tipo: d.tipo, publicado_dof: d.publicado_dof ?? null, fuente_url: d.fuente_url ?? null, estatus: d.estatus })),
      aviso: meta.aviso, ruta: `decretos/${a}/spe` };
    if (documento) {
      const id = String(documento).trim().toLowerCase().replace(/\.md$/, "");
      if (!/^[a-z0-9-]+$/.test(id) || !res.documentos.some((d) => d.id === id)) return null;
      const [fm, cuerpo] = parseFrontMatter(fs.readFileSync(path.join(dir, `${id}.md`), "utf8"));
      res.texto_documento = { id, titulo: fm.titulo, publicado_dof: fm.publicado_dof ?? null, fuente_url: fm.fuente_url ?? null, estatus: fm.estatus, aviso: fm.aviso ?? null, texto: strip(cuerpo) };
    }
    return res;
  }

  // ---- Reglas de la RMF: rmf/<anio>/<carpeta>/reglas/regla-<id>.md (una resolución por carpeta, con _meta.json)
  /** Carpetas de resoluciones (una regla por archivo) de un año: [{sigla, carpeta, dir, meta}]. */
  resoluciones(anio) {
    const base = path.join(this.raiz, "rmf", String(anio));
    if (!esDir(base)) return [];
    const res = [];
    for (const n of fs.readdirSync(base).sort()) {
      const dir = path.join(base, n);
      const meta = this.leerMeta(dir);
      if (meta?.sigla && !esAnexoCriterios(meta) && (meta.tipo === "modificacion" || esDir(path.join(dir, "reglas")))) {
        res.push({ sigla: meta.sigla, carpeta: n, dir, meta });
      }
    }
    return res;
  }

  avisoRmf(anio) {
    const modificaciones = this.resoluciones(anio)
      .filter((r) => esModificacion(r) && String(r.meta.modifica).toUpperCase() === "RMF")
      .map((r) => r.meta).sort(compararPublicacion);
    return AVISO_RMF(modificaciones);
  }

  /** Reglas originales y adiciones completas bajo la sigla de la resolución que modifican. */
  *recorrerReglas() {
    for (const anio of this.aniosReglas()) {
      const resoluciones = this.resoluciones(anio);
      const originales = resoluciones.filter((r) => !esModificacion(r));
      const modificaciones = resoluciones.filter(esModificacion).sort((a, b) => compararPublicacion(a.meta, b.meta));
      const vistas = new Set();
      for (const r of [...originales, ...modificaciones]) {
        const dir = path.join(r.dir, "reglas");
        if (!esDir(dir)) continue;
        for (const n of fs.readdirSync(dir).sort()) {
          if (!/^regla-.*\.md$/.test(n)) continue;
          const { fm, texto, ruta } = leerRegla(path.join(dir, n));
          const modificacion = esModificacion(r);
          const regla = String(fm.regla ?? n.slice(6, -3));
          const ley = modificacion ? r.meta.modifica : (fm.ley ?? r.sigla);
          const clave = `${String(ley).toUpperCase()}|${regla}`;
          if (modificacion && (!adicionCompleta(fm) || vistas.has(clave))) continue;
          vistas.add(clave);
          if (modificacion) {
            fm.adicionada_por = nombreModificacion(fm, r.meta);
            fm.estatus ??= "vigente";
          }
          yield { fm: { ...fm, ley, regla, vigencia_anio: fm.vigencia_anio ?? anio }, texto, ruta };
        }
      }
    }
  }

  aniosReglas() {
    const base = path.join(this.raiz, "rmf");
    if (!esDir(base)) return [];
    return fs.readdirSync(base).filter((n) => /^\d+$/.test(n) && this.resoluciones(n).length).map(Number).sort((a, b) => a - b);
  }

  /** "2.7.1.1", "2.7.1.1.", "regla 2.7.1.1" -> "2.7.1.1"; null si no tiene forma de regla. */
  normalizarRegla(texto) {
    const t = String(texto ?? "").trim().replace(/^regla\s+/i, "").replace(/\.+$/, "");
    return /^\d{1,2}(\.\d{1,3}){1,4}$/.test(t) ? t : null;
  }

  _leerModificaciones(id, resoluciones, sigla) {
    const archivos = [];
    for (const r of resoluciones) {
      if (!esModificacion(r) || String(r.meta.modifica).toUpperCase() !== sigla) continue;
      const ruta = path.join(r.dir, "reglas", `regla-${id}.md`);
      if (!fs.existsSync(ruta)) continue;
      const archivo = leerRegla(ruta);
      const { fm } = archivo;
      const cambio = {
        resolucion: nombreModificacion(fm, r.meta), numero: fm.numero ?? r.meta.numero,
        publicacion_dof: fm.publicacion_dof ?? r.meta.publicacion_dof, cambio: fm.cambio,
        alcance: fm.alcance ?? "", titulo: fm.titulo ?? null, texto: archivo.texto,
        ruta: path.relative(this.raiz, ruta).split(path.sep).join("/"),
      };
      archivos.push({ ...archivo, cambio, resolucion: r });
    }
    return archivos.sort((a, b) => compararPublicacion(a.cambio, b.cambio));
  }

  modificacionesDe(regla, { anio = null, sigla = "RMF" } = {}) {
    const id = this.normalizarRegla(regla);
    if (!id) throw new Error(`regla no reconocida: ${JSON.stringify(regla)} (se espera un número como 2.7.1.1)`);
    const a = anio ?? this.aniosReglas().at(-1);
    return this._leerModificaciones(id, this.resoluciones(a), String(sigla).toUpperCase()).map((m) => m.cambio);
  }

  /** Devuelve la ficha de la regla o null si no existe. */
  obtenerRegla(regla, { anio = null, sigla = "RMF" } = {}) {
    const id = this.normalizarRegla(regla);
    if (!id) throw new Error(`regla no reconocida: ${JSON.stringify(regla)} (se espera un número como 2.7.1.1)`);
    const a = anio ?? this.aniosReglas().at(-1);
    if (a === undefined) return null;
    const resoluciones = this.resoluciones(a);
    const siglaNormalizada = String(sigla).toUpperCase();
    const r = resoluciones.find((x) => x.sigla.toUpperCase() === siglaNormalizada);
    const ruta = r && path.join(r.dir, "reglas", `regla-${id}.md`);
    const original = ruta && fs.existsSync(ruta) ? leerRegla(ruta) : null;
    const archivos = this._leerModificaciones(id, resoluciones, siglaNormalizada);
    const adicion = original ? null : archivos.find((m) => adicionCompleta(m.fm));
    const fuente = original ?? adicion;
    if (!fuente) return null;
    const { fm, texto } = fuente;
    const meta = r?.meta ?? adicion.resolucion.meta;
    const ficha = {
      ley: fm.ley ?? r?.sigla ?? adicion.resolucion.meta.modifica,
      nombre_ley: fm.nombre_ley ?? meta.nombre_oficial ?? null, regla: fm.regla ?? id, titulo: fm.titulo ?? null,
      ubicacion: fm.ubicacion ?? null, anio_vigencia: fm.vigencia_anio ?? a, publicacion_dof: fm.publicacion_dof ?? null,
      estatus: fm.estatus ?? (adicion ? "vigente" : null),
      fundamento: fm.fundamento ?? (adicion ? adicion.fundamento : ""),
      referencias_leyes: fm.referencias_leyes ?? {}, referencias_reglas: fm.referencias_reglas ?? [],
      pagina_pdf: fm.pagina_pdf ?? null, fuente_url: fm.fuente_url ?? null, fecha_descarga: fm.fecha_descarga ?? null,
      modificaciones_aplicadas: meta.modificaciones_aplicadas ?? [], texto,
      ruta: path.relative(this.raiz, fuente.ruta).split(path.sep).join("/"),
    };
    if (!resoluciones.some((x) => esModificacion(x) && String(x.meta.modifica).toUpperCase() === siglaNormalizada)) {
      return ficha;
    }
    const modificaciones = archivos.map((m) => m.cambio);
    const derogacion = modificaciones.findLast((m) => m.cambio === "derogacion");
    return {
      ...ficha, modificaciones, estatus_vigente: derogacion ? "derogada" : ficha.estatus,
      origen: adicion ? `adicionada por la ${adicion.cambio.resolucion}` : ficha.ley,
      ...(derogacion ? { derogada_desde: derogacion.publicacion_dof } : {}),
    };
  }

  // ---- Criterios del SAT: originales y modificaciones publicadas de cada anexo.
  normalizarClave(texto) {
    const clave = String(texto ?? "").trim().replace(/\s*\/\s*/g, "/").toUpperCase();
    return /^\d+(?:\/[A-Z][A-Z0-9]*)+\/(?:N|PI|NV)$/.test(clave) ? clave : null;
  }

  _anexosCriterios(anio) {
    const base = path.join(this.raiz, "rmf", String(anio));
    if (!esDir(base)) return [];
    return fs.readdirSync(base).sort().flatMap((carpeta) => {
      const dir = path.join(base, carpeta);
      const meta = this.leerMeta(dir);
      return esAnexoCriterios(meta) && esDir(path.join(dir, "criterios")) ? [{ dir, meta }] : [];
    }).sort((a, b) => compararPublicacion(a.meta, b.meta));
  }

  aniosCriterios() {
    const base = path.join(this.raiz, "rmf");
    if (!esDir(base)) return [];
    return fs.readdirSync(base).filter((n) => /^\d+$/.test(n) && this._anexosCriterios(n).length).map(Number).sort((a, b) => a - b);
  }

  *_criterios(anio, clave = null) {
    const fichas = new Map();
    for (const { dir, meta } of this._anexosCriterios(anio)) {
      for (const estatus of ["vigente", "derogado"]) {
        const carpeta = path.join(dir, "criterios", estatus === "derogado" ? "derogados" : "");
        if (!esDir(carpeta)) continue;
        const nombres = clave ? [`criterio-${clave.replaceAll("/", "-")}.md`] : fs.readdirSync(carpeta).sort();
        for (const nombre of nombres) {
          if (!/^criterio-.*\.md$/.test(nombre)) continue;
          const archivo = path.join(carpeta, nombre);
          if (clave && !fs.existsSync(archivo)) continue;
          const [fm, cuerpo] = parseFrontMatter(fs.readFileSync(archivo, "utf8"));
          if (!this.normalizarClave(fm.clave)) continue;
          const ruta = path.relative(this.raiz, archivo).split(path.sep).join("/");
          const texto = cuerpo.replace(/^\n+|\n+$/g, "");
          const datos = {
            clave: fm.clave, titulo: fm.titulo, anexo: meta.anexo, grupo: fm.grupo, estatus, anio_vigencia: anio,
            publicacion_dof: fm.publicacion_dof ?? meta.publicacion_dof, fuente_url: fm.fuente_url ?? meta.fuente_url,
            pagina_pdf: fm.pagina_pdf, texto, ruta,
          };
          const identidad = `${meta.anexo}|${fm.clave}`;
          if (!fichas.has(identidad)) fichas.set(identidad, {});
          const grupo = fichas.get(identidad);
          const modificado = meta.tipo === "modificacion";
          const cambio = fm.cambio;
          const seccion = cambio === "derogacion" ? "vigente" : estatus;
          const resolucion = fm.resolucion ?? `${meta.numero}a modificación al Anexo ${meta.anexo}`;
          if (!modificado || cambio === "adicion") {
            grupo[seccion] = { ...datos, estatus_vigente: estatus, modificaciones: [],
              origen: modificado ? `adicionado por la ${resolucion}` : `Anexo ${meta.anexo}` };
          }
          const ficha = grupo[seccion];
          if (!modificado || !ficha) continue;
          ficha.modificaciones.push({ resolucion, numero: fm.numero ?? meta.numero, cambio, titulo: datos.titulo,
            publicacion_dof: datos.publicacion_dof, fuente_url: datos.fuente_url, pagina_pdf: datos.pagina_pdf, texto, ruta });
          if (cambio === "derogacion") ficha.estatus_vigente = "derogado";
        }
      }
    }
    for (const { vigente, derogado } of fichas.values()) {
      if (vigente) yield derogado ? { ...vigente, homonimo_derogado: { titulo: derogado.titulo } } : vigente;
      if (derogado) yield derogado;
    }
  }

  *recorrerCriterios() {
    for (const anio of this.aniosCriterios()) yield* this._criterios(anio);
  }

  obtenerCriterio(clave, { anio = null, derogado = false } = {}) {
    const id = this.normalizarClave(clave);
    if (!id) return null;
    const a = anio ?? this.aniosCriterios().at(-1);
    if (a === undefined) return null;
    const fichas = [...this._criterios(a, id)];
    const historico = fichas.find((f) => f.estatus === "derogado");
    return derogado ? historico ?? fichas.find((f) => f.estatus_vigente === "derogado") ?? null : fichas[0] ?? null;
  }

  *recorrerTratados() {
    for (const pais of new Set(PAISES_TRATADOS.values())) {
      const base = path.join(this.raiz, "tratados", pais);
      if (!esDir(base)) continue;
      for (const documento of fs.readdirSync(base)) {
        if (!/^(convenio|protocolo-\d{4})$/.test(documento)) continue;
        const dir = path.join(base, documento);
        if (!esDir(dir)) continue;
        for (const archivo of fs.readdirSync(dir)) {
          const articulo = /^(?:art-)?([0-9A-Z-]+|protocolo)\.md$/.exec(archivo)?.[1];
          if (!articulo || archivoTratado(articulo) !== archivo) continue;
          const ficha = this.obtenerTratado(pais, articulo, { documento });
          if (ficha) yield { ...ficha, articulo: ficha.articulo ?? "protocolo", ruta: path.join(dir, archivo) };
        }
      }
    }
  }

  /** Artículo de un convenio o protocolo y modificaciones publicadas en el DOF. */
  obtenerTratado(pais, articulo, { documento = "convenio" } = {}) {
    const id = PAISES_TRATADOS.get(String(pais).trim().toLowerCase());
    const doc = String(documento).trim().toLowerCase();
    const archivo = archivoTratado(articulo);
    if (!id || !archivo || !/^(?:convenio|protocolo-\d{4})$/.test(doc)) return null;

    const base = path.join(this.raiz, "tratados", id);
    const rutaMeta = path.join(base, "_meta.json");
    if (!fs.existsSync(rutaMeta)) return null;
    const meta = JSON.parse(fs.readFileSync(rutaMeta, "utf8"));
    const ficha = leerArchivoTratado(path.join(base, doc, archivo));
    if (!ficha) return null;

    const modificaciones = [];
    if (doc === "convenio") {
      for (const protocolo of meta.documentos) {
        if (!/^protocolo-\d{4}$/.test(protocolo.documento)) continue;
        for (const [art, afectados] of Object.entries(protocolo.modificaciones ?? {})) {
          if (!afectados.includes(String(ficha.articulo))) continue;
          const cambio = leerArchivoTratado(path.join(base, protocolo.documento, archivoTratado(art)));
          if (cambio) modificaciones.push({ ...cambio, entrada_en_vigor: protocolo.entrada_en_vigor ?? null });
        }
      }
      modificaciones.sort((a, b) => a.publicacion_dof.localeCompare(b.publicacion_dof));
    }
    const dias = (Date.now() - Date.parse(meta.revisado_el)) / 86_400_000;
    return {
      ...ficha, pais: id, nombre_oficial: meta.nombre_oficial, documento: doc,
      revisado_el: meta.revisado_el, modificaciones,
      aviso_revision: dias > 365 ? AVISO_REVISION_TRATADO : null,
    };
  }

  /** Consulta el registro en la carpeta privada configurada, independientemente del paquete. */
  obtenerTesis(registro) {
    const id = String(registro).trim();
    const privada = process.env.LEYES_MX_PRIVADO || leerConfig().privado;
    const carpeta = typeof privada === "string" && privada.trim() ? path.resolve(privada, "tesis") : null;
    if (!carpeta || !esDir(carpeta)) return { estado: "sin_carpeta" };
    if (!/^\d+$/.test(id)) return { estado: "no_encontrado" };

    let contenido;
    try {
      contenido = fs.readFileSync(path.join(carpeta, `${id}.md`), "utf8");
    } catch (e) {
      if (e.code === "ENOENT") return { estado: "no_encontrado" };
      throw new Error("No se pudo leer la ficha de tesis.");
    }
    const [campos, cuerpo] = parseFrontMatter(contenido);
    const claves = ["rubro", "epoca", "organo", "tipo", "fecha_consulta", "verificada_por"];
    const texto = strip(cuerpo);
    if (String(campos.registro_digital) !== id || !texto ||
        claves.some((clave) => typeof campos[clave] !== "string" || !campos[clave].trim())) {
      throw new Error("La ficha de tesis está incompleta o su registro no coincide.");
    }
    return {
      estado: "encontrado", registro_digital: id,
      ...Object.fromEntries(claves.map((clave) => [clave, campos[clave]])), texto,
    };
  }

  // ---- Temas: temas.json (vocabulario) y temas/<anio>/_indice.json (derivado; ver docs/temas.md)
  aniosTemas() {
    const base = path.join(this.raiz, "temas");
    if (!esDir(base)) return [];
    return fs.readdirSync(base).filter((n) => /^\d+$/.test(n) && fs.existsSync(path.join(base, n, "_indice.json"))).map(Number).sort((a, b) => a - b);
  }

  /** {anio, temas:[{id, nombre, descripcion, documentos}], documentos, cobertura} o null si estos datos no traen temas. */
  temas(anio = null) {
    const anios = this.aniosTemas();
    const vigente = this.anioPorDefecto() ?? new Date().getFullYear();
    const a = anio ?? anios.filter((y) => y <= vigente).at(-1) ?? null;
    if (a === null || !anios.includes(Number(a))) return null;
    this._temas ||= {};
    if (!this._temas[a]) {
      const idx = JSON.parse(fs.readFileSync(path.join(this.raiz, "temas", String(a), "_indice.json"), "utf8"));
      let voc = [];
      try { voc = JSON.parse(fs.readFileSync(path.join(this.raiz, "temas.json"), "utf8")).temas; } catch { /* sin vocabulario: se listan solo los nombres */ }
      const desc = Object.fromEntries(voc.map((t) => [t.id, t]));
      this._temas[a] = { anio: a, idx, lista: Object.entries(idx.temas).map(([id, t]) => ({ id, nombre: t.nombre, descripcion: desc[id]?.descripcion ?? "",
        palabras: desc[id]?.palabras ?? [], documentos: t.documentos })) };
    }
    const t = this._temas[a];
    return { anio: a, temas: t.lista, documentos: t.idx.documentos, cobertura: t.idx.cobertura, vocabulario_sha256: t.idx.vocabulario_sha256 };
  }

  /** Resuelve un tema por id exacto o por nombre (sin acentos ni mayúsculas, por contención). {tema} | {ambiguo:[...]} | null. */
  resolverTema(clave, anio = null) {
    const info = this.temas(anio);
    if (!info) return null;
    const n = (x) => String(x).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    const c = n(clave);
    let m = info.temas.filter((t) => t.id === c || n(t.nombre) === c);
    if (!m.length) m = info.temas.filter((t) => t.id.includes(c) || n(t.nombre).includes(c));
    // una pregunta más larga que el nombre ("DIOT de RESICO"): los temas cuyo id o alguna de sus palabras aparece completa en ella
    if (!m.length) {
      const plano = (x) => ` ${n(x).replace(/[^a-z0-9]+/g, " ").trim()} `;
      m = info.temas.filter((t) => [t.id, ...t.palabras].some((p) => plano(p).trim().length >= 4 && plano(clave).includes(plano(p))));
    }
    if (!m.length) return null;
    return m.length === 1 ? { tema: m[0], anio: info.anio } : { ambiguo: m.map((t) => ({ id: t.id, nombre: t.nombre })) };
  }

  /** Documentos de un tema, de mayor a menor puntaje. Cada uno: {ley, id, tipo, puntaje, donde, titulo}. */
  documentosDeTema(id, { anio = null, ley = null, minimo = 1, limite = 25 } = {}) {
    const info = this.temas(anio);
    if (!info) return null;
    const t = this._temas[info.anio].idx.temas[id];
    if (!t) return null;
    const DONDE = { e: "encabezado", t: "texto", f: "fundamento" };
    let todos = t.entradas.map(([l, i, p, d, adicionadaPor]) => ({
      ley: l, id: i, puntaje: p, donde: [...d].map((x) => DONDE[x]),
      ...(adicionadaPor ? { adicionada_por: adicionadaPor } : {}),
    }));
    if (ley) todos = todos.filter((x) => x.ley.toUpperCase() === String(ley).toUpperCase());
    todos = todos.filter((x) => x.puntaje >= minimo).sort((x, y) => y.puntaje - x.puntaje || x.ley.localeCompare(y.ley) || compararIds(x.id, y.id));
    const regla = (x) => x.adicionada_por || (/^\d+(\.\d+)+$/.test(x.id) && this.resoluciones(info.anio).some((r) => r.sigla === x.ley));
    const lista = todos.slice(0, limite).map((x) => {
      x.tipo = regla(x) ? "regla" : "articulo";
      try {
        if (x.tipo === "regla") x.titulo = this.obtenerRegla(x.id, { anio: info.anio, sigla: x.ley })?.titulo ?? null;
        else {
          const v = this.vista(x.ley, info.anio);
          const [fm, cuerpo] = parseFrontMatter(fs.readFileSync(v.archivo(nombreArchivo(normalizarId(x.id))), "utf8"));
          const ub = String(fm.ubicacion ?? "").split(" > ").pop();
          x.titulo = (ub ? `${ub}. ` : "") + textoArticulo(cuerpo).replace(/^#[^\n]*\n+/, "").replace(/\s+/g, " ").slice(0, 90);
        }
      } catch { x.titulo = null; }
      return x;
    });
    return { anio: info.anio, total: todos.length, lista };
  }

  ficha(fm, cuerpo, ruta) {
    const d = {
      ley: fm.ley ?? null, nombre_ley: fm.nombre_ley ?? null, articulo: fm.articulo ?? null,
      anio_vigencia: fm.vigencia_anio ?? null, ultima_reforma_dof: fm.ultima_reforma_dof ?? null,
      estatus: fm.estatus ?? null, fuente_url: fm.fuente_url ?? null, fecha_descarga: fm.fecha_descarga ?? null,
      texto: strip(cuerpo), ruta: path.relative(this.raiz, ruta).split(path.sep).join("/"),
    };
    if (fm.estatus !== "vigente" && fm.estatus !== "derogado") {
      d.aviso = AVISO_PROYECTO;
      d.estado_proyecto = fm.estado_proyecto || fm.estatus;
      d.entrada_en_vigor = fm.entrada_en_vigor ?? null;
    }
    return d;
  }

  advertencias(meta, id) {
    if (!meta) return [];
    return (meta.advertencias || []).filter((a) => !a.articulos?.length || a.articulos.includes(id)).map((a) => a.texto);
  }

  /** Devuelve la ficha o null si no existe (nunca inventa). Lanza Error si el artículo no es reconocible. */
  obtenerArticulo(ley, articulo, { anio = null, incluirProyectos = false } = {}) {
    const id = normalizarId(articulo);
    if (!id) throw new Error(`articulo no reconocido: ${JSON.stringify(articulo)}`);
    const a = anio || this.anioPorDefecto(ley);
    if (a !== null) {
      const v = this.vista(ley, a);
      const f = v?.archivo(nombreArchivo(id));
      if (f) {
        const [fm, cuerpo] = parseFrontMatter(fs.readFileSync(f, "utf8"));
        const ficha = this.ficha(v.ajustar(fm, f), textoArticulo(cuerpo), f);
        ficha.notas_reforma = notas(cuerpo);
        ficha.advertencias = this.advertencias(v.meta, id);
        return ficha;
      }
    }
    if (incluirProyectos) {
      for (const ya of [...this.anioProyectos()].reverse()) {
        const d = this.dirLey(path.join(this.raiz, "proyectos", String(ya)), ley);
        if (d && fs.existsSync(path.join(d, nombreArchivo(id)))) {
          const f = path.join(d, nombreArchivo(id));
          const [fm, cuerpo] = parseFrontMatter(fs.readFileSync(f, "utf8"));
          return this.ficha(fm, textoArticulo(cuerpo), f);
        }
      }
    }
    return null;
  }

  obtenerTransitorios(ley, anio = null) {
    const a = anio || this.anioPorDefecto(ley);
    if (a === null) return null;
    const v = this.vista(ley, a);
    if (!v) return null;
    const f = v.archivo("transitorios.md");  // la capa más reciente que lo traiga (una capa sin cambios en los transitorios hereda el anterior)
    if (!f) return null;
    const [fm, cuerpo] = parseFrontMatter(fs.readFileSync(f, "utf8"));
    const fmv = v.ajustar(fm, f);
    return { ley: fmv.ley ?? null, nombre_ley: fmv.nombre_ley ?? null, anio_vigencia: fmv.vigencia_anio ?? null, ultima_reforma_dof: fmv.ultima_reforma_dof ?? null,
      estatus: fmv.estatus ?? null, fuente_url: fm.fuente_url ?? null, fecha_descarga: fm.fecha_descarga ?? null, texto: strip(cuerpo),
      advertencias: this.advertencias(v.meta, null), ruta: path.relative(this.raiz, f).split(path.sep).join("/") };
  }

  /** Recorre todos los artículos: callback({fm, cuerpo, texto, ruta, proyecto}). Las leyes se recorren por su vista de cada año
   *  (lo heredado de una capa anterior aparece en cada año que lo hereda, con el año de vigencia de esa vista). */
  *recorrer({ proyectos = false, anio = null, anioProyecto = null } = {}) {
    const anios = anio === null ? this.anios() : [anio];
    for (const a of anios) {
      for (const sig of this.siglasDisponibles(a)) {
        const v = this.vista(sig, a);
        for (const f of v.nombres()) {
          const ruta = v.archivo(f);
          const [fm, cuerpo] = parseFrontMatter(fs.readFileSync(ruta, "utf8"));
          yield { fm: v.ajustar(fm, ruta), cuerpo, texto: textoArticulo(cuerpo), ruta };
        }
      }
    }
    const base = path.join(this.raiz, "proyectos");
    if (proyectos && esDir(base)) {
      for (const anio of fs.readdirSync(base).sort()) {
        const da = path.join(base, anio);
        if (!/^\d+$/.test(anio) || (anioProyecto !== null && Number(anio) !== anioProyecto) || !esDir(da)) continue;
        for (const sig of fs.readdirSync(da).sort()) {
          const dl = path.join(da, sig);
          if (!esDir(dl)) continue;
          for (const f of fs.readdirSync(dl).sort()) {
            if (idDesdeArchivo(f) === null) continue;
            const ruta = path.join(dl, f);
            const [fm, cuerpo] = parseFrontMatter(fs.readFileSync(ruta, "utf8"));
            yield { fm, cuerpo, texto: textoArticulo(cuerpo), ruta };
          }
        }
      }
    }
  }
}

export { compararIds };
