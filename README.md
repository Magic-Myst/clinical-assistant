# Asistente Clínico (web)

Página web de apoyo a la decisión clínica para medicina interna, basada en el skill **clinical-assistant v7.0**. Funciona con IA gratuita (Groq, con OpenRouter de respaldo), así que no consume tokens de Claude. La evidencia se consulta en vivo en PubMed, ClinicalTrials.gov y Europe PMC.

> ⚠️ Es una herramienta de **apoyo a la decisión**. Todo lo que produce es un borrador que el médico tratante debe revisar. No es un diagnóstico ni una prescripción.

## Qué hace

| Pestaña | Qué hace | ¿Necesita IA? |
|---|---|---|
| 🩺 **Analizar caso** | Estructura el caso, arma el diferencial con entidades nombradas y sus pruebas discriminantes, identifica datos "bisagra", busca guías, metaanálisis y ensayos en PubMed, busca ensayos reclutando (primero los que tienen sede en México), y genera la junta clínica y el plan como árbol de decisión. Permite agregar datos de seguimiento. | Sí |
| 📚 **Buscar evidencia** | Traduce la pregunta al inglés, busca en PubMed y ordena por nivel: guías → metaanálisis → ECA → observacionales. Excluye artículos retractados y marca erratas. Botón opcional para que la IA compare los estudios. | No (la síntesis sí) |
| 🆕 **Novedades** | Publicaciones de los últimos 2 años, ensayos reclutando y preprints (marcados como N3). | No (el resumen sí) |
| 🧮 **Calculadoras** | Síndrome metabólico, IMC/cintura-talla, HOMA-IR, TyG, FINDRISC, TFGe CKD-EPI 2021 + KDIGO, FIB-4, MELD-Na, Child-Pugh, CHA₂DS₂-VA(Sc), HAS-BLED, Wells TEP/TVP, CURB-65, qSOFA, y una calculadora de Bayes que indica si una prueba cambia la decisión. | No |

### Novedades de la versión 3.2: nuevo diseño y aviso de capacidad
- **Rediseño completo:** sistema visual de herramienta clínica (fondo gris frío, hojas blancas, IBM Plex Sans y Familjen Grotesk, un solo azul para la acción principal), barra superior con íconos, hoja del caso con lista de verificación al lado, pasos con su estado y reporte con ficha y tablas regladas. Todo el funcionamiento se conserva.
- **Aviso de capacidad:** cada resultado dice al inicio si se hizo con todos los modelos previstos o con capacidad reducida o baja (por ejemplo, "Respondieron 4 de 6 revisores" o "lo redactó un modelo de respaldo"), con la recomendación de tomarlo con más cautela y repetirlo más tarde.

### Novedades de la versión 3.1: memoria de respuestas
- Una consulta idéntica a la IA (mismo paso, mismo texto del caso, mismas imágenes) reutiliza durante 24 h la respuesta ya obtenida. Repetir un análisis sin cambios no gasta consultas, y si un paso falló solo se vuelve a pedir ese paso. Cualquier cambio en el caso cambia la consulta y se pide de nuevo. La ficha dice cuántas consultas fueron nuevas y cuántas reutilizadas; en Ajustes se puede borrar la memoria.

### Novedades de la versión 3.0: veracidad y calibración
- **Citas comprobadas contra su contenido:** antes del consejo, cada frase con PMID se compara con el artículo citado; si el artículo trata de otra cosa, la cita se retira y el acta lo dice.
- **Calibración por código:** se detecta cuando las probabilidades del diagnóstico diferencial suman más de 100% o cuando una confianza "Alta" descansa solo en evidencia de bajo nivel.
- **Alerta de patrón:** diabetes que empeora (o de inicio reciente) con pérdida de peso en mayores de 50 años se marca como señal descrita de cáncer de páncreas; el análisis debe responderla.
- **Términos HPO validados:** se descartan coincidencias con calificativos ajenos ("leucocitaria", "durante infecciones"), que desviaban la investigación profunda.
- Si la estructura del caso llega incompleta se pide de nuevo; estudios en animales se apartan; la réplica conserva el contenido clínico marcándolo para verificar.

### Novedades de la versión 2.8: más lento, más sólido
- **Redactor más fuerte primero:** Gemini Pro si la clave lo permite, luego Gemini Flash razonando más; ante saturación pasajera espera y reintenta en vez de bajar a un modelo débil.
- **Consejo paciente:** los revisores arrancan escalonados y los que fallan se reintentan en dos rondas (30 y 60 segundos).
- **Réplica de la junta (fase P7 del skill):** cada observación de una sola voz recibe respuesta; lo aceptado se corrige y lo rechazado queda con los dos argumentos para el médico.
- El análisis tarda de 5 a 10 minutos (hasta 15 en casos complejos).

### Novedades de la versión 2.1: calculadoras validadas y consejo más confiable
- **Calculadoras validadas contra una implementación independiente**, con valores publicados, límites de categoría y 500,000 casos al azar por calculadora. Se corrigió: la categoría ahora coincide siempre con el número mostrado (IMC 24.96 se muestra 25.0 y es sobrepeso; TFGe que redondea a 60 es G2), redondeo exacto sin errores de punto flotante, rechazo de datos imposibles (talla en metros, plaquetas en unidades, creatinina en µmol/L, glucosa en mmol/L) y presión arterial incompleta en síndrome metabólico.
- **Estado hiperosmolar con el criterio del consenso ADA/EASD/JBDS 2024:** osmolaridad efectiva >300 o total >320 mOsm/kg.
- **GPT gratuito** como sexto revisor, vía GitHub Models (token de GitHub).
- **Modelos gratuitos de OpenRouter que se actualizan solos:** el Worker consulta cada 6 horas cuáles siguen gratis y elige uno de la familia correcta.
- **Consejo:** un modelo ya no revisa su propio texto; los diagnósticos propuestos, pruebas sugeridas y datos pendientes ya no se marcan como "dato inventado"; una corrección ya no duplica texto.
- **Evidencia:** se apartan artículos de embarazo o pediatría cuando el caso no lo es; una revisión sin búsqueda sistemática deja de contarse como metaanálisis; GRADE de una revisión sistemática parte de "alta" solo si agrupa ensayos aleatorizados.
- **Investigación profunda** se activa también cuando 2 o más hallazgos quedan sin explicar.
- La ficha dice qué modelos fallaron antes del que redactó.

### Novedades de la versión 2.0: más fuentes gratuitas de IA
- **Cinco revisores de cinco familias:** Qwen, Gemini (Google), Llama (Meta), Mistral y DeepSeek/GLM. Cada uno tiene respaldos, de modo que si uno se satura el consejo no se queda corto.
- **Gemini y Mistral** se suman con claves gratuitas; Gemini también lee imágenes. **La IA incluida en Cloudflare** queda como último respaldo, sin clave.
- En Ajustes, "Probar conexión" dice qué fuentes están conectadas y cuáles faltan.

### Novedades de la versión 1.9: un solo botón que se adapta a la complejidad
- **Un solo "Analizar caso".** Se quitó el botón "Caso de diagnóstico difícil". Igual que en el skill (fase P2c), el análisis revisa unos criterios de disparo: ninguna hipótesis explica el cuadro, 3 o más hipótesis sin prueba que las separe, odisea diagnóstica, varios sistemas afectados, poca evidencia, falla de 2 o más tratamientos, sospecha de enfermedad rara, o que el médico lo pida ("nadie sabe qué tiene"). Si se cumple alguno, la investigación profunda se activa sola dentro del mismo análisis y la junta debe aceptar, rechazar o reordenar cada candidato. El paso dice por qué se activó o por qué no hizo falta.
- **Búsquedas por combinación que sí encuentran.** Sin comillas, de tres hallazgos a pares, más "diagnóstico diferencial" del hallazgo más específico y una búsqueda propia para cada candidato; los artículos se asignan a su candidato por código.
- **Fenotipo limpio.** Solo hallazgos anormales; los valores normales y los índices calculados ya no cuentan como hallazgos.
- **HPO y Monarch corregidos.** Los términos HPO muestran su nombre y la consulta a Monarch prueba las dos formas de dirección de su API.
- **Consejo más robusto.** Los revisores que fallan se reintentan una vez tras 20 segundos, el acta muestra el motivo exacto del fallo y no se "corrige" lo que calcula la propia página.

### Novedades de la versión 1.8: cuarto revisor y consejo ampliable

- Cuarto revisor automático de otra familia (GLM o Mistral por OpenRouter; respaldo: el modelo gratuito disponible).
- El consejo se arma con las tareas que ofrece el Worker: para sumar un quinto revisor basta agregar `council_e` en la variable `PROVIDERS` de Cloudflare, sin tocar el código. Ejemplo con una clave de Mistral (`MISTRAL_KEY`) o de un proveedor de pago:
```json
{ "council_e": [{ "name": "mistral", "url": "https://api.mistral.ai/v1/chat/completions", "key": "MISTRAL_KEY", "model": "mistral-small-latest", "extra": {} }] }
```

### Novedades de la versión 1.7: consejo de revisión

- **Tres revisores de familias distintas al redactor** (Qwen, DeepSeek y Llama o Gemma; si un modelo gratuito deja de existir, el Worker pasa al siguiente) revisan cada análisis por separado, sin verse entre sí.
- **Reglas de consenso:** lo que señalan 2 o más revisores se corrige; lo que detecta el código de la página se corrige si algún revisor propone el arreglo; lo que señala uno solo no se toca y aparece como "Una sola voz: decida usted".
- **Acta del consejo** en cada resultado: qué modelo revisó, qué se corrigió y por cuántos votos.
- **Segunda opinión manual** con cuenta gratuita: botones que copian todo el material y abren Claude o ChatGPT.
- Requiere el Worker 1.6 y la clave `OPENROUTER_API_KEY` (los revisores 2 y 3 dependen de OpenRouter cuando Groq no tiene el modelo).

### Novedades de la versión 1.6: artículo concreto (modo M9)

En la Biblioteca, pegue un **PMID**, un **DOI**, un enlace de PubMed o el **título** de un artículo (o elija el enfoque "Un artículo concreto"). La página muestra la ficha del artículo con diseño, nivel N, GRADE preliminar y alertas de retracción o fe de erratas; el instrumento que corresponde a su diseño (RoB 2, AMSTAR-2, QUADAS-2, ROBINS-I, AGREE II o CARE); enlace al texto completo gratuito si existe; y artículos relacionados. El botón **¿Es confiable este estudio?** evalúa cada dominio con una frase copiada del resumen: la página comprueba que cada frase y cada cifra aparezcan en el resumen, y el segundo modelo revisa el resto.

### Novedades de la versión 1.5: Biblioteca por tema

La pestaña **Biblioteca** reúne en una sola búsqueda (por enfermedad, diagnóstico, tratamiento o palabra clave):
guías y consensos, revisiones Cochrane, metaanálisis, ensayos aleatorizados (PubMed); textos de referencia como StatPearls y GeneReviews (NCBI Bookshelf vía Europe PMC); artículos en español y texto completo gratuito (Europe PMC); ensayos en curso (ClinicalTrials.gov); la ficha técnica del fármaco (openFDA, enfoque Fármacos); y material para pacientes en español (MedlinePlus). Tiene temas rápidos de síndrome metabólico y diabetes, **Mis temas** guardados que marcan lo **Nuevo** desde la última consulta, y un **Panorama del tema con IA** que solo cita la evidencia listada. Requiere el Worker 1.5.

### Novedades de la versión 1.4

- **Verificación por código:** toda cifra estadística (%, HR, OR, sensibilidad…) que se atribuya a un PMID debe aparecer en el resumen de ese artículo; si no, se marca. Las tendencias del propio paciente ("HbA1c 11.8% (hace 8 meses 7.4%)") se calculan por mes. Tabla GRADE preliminar calculada por la página.
- **Fichas técnicas oficiales (openFDA):** interacciones encontradas en el texto de la etiqueta (★★★) y dosis de referencia que recibe el revisor. Son etiquetas de EE. UU.
- **Búsqueda en dos rondas:** otro modelo detecta qué preguntas decisivas quedaron sin evidencia y lanza hasta 2 búsquedas más.
- **Junta entre modelos:** Contrario, Outsider y Genetista los escribe otro modelo sin ver el análisis; el análisis principal debe aceptar o rechazar cada voz.
- **Caso de diagnóstico difícil (P2c):** fenotipo sin etiquetas previas, términos HPO (NLM), coincidencia de fenotipos (Monarch; si no responde, se omite), búsqueda por combinaciones de hallazgos, hasta 3 ciclos con reglas de paro, tabla de candidatos con el porcentaje que explica cada uno (calculado por la página), orden "primero lo tratable y urgente" y auditoría final de etiquetas.
- **Mejora continua:** botones "Útil" / "Tenía un error" en cada análisis; se exportan desde Ajustes.
- **Llevar a Claude:** copia todo lo reunido para continuar el caso con el skill completo.
- Requiere actualizar el Worker (fuentes nuevas permitidas en el puente).

### Novedades de la versión 1.3

- **Evidencia pertinente:** cada búsqueda lleva términos clave y la página descarta los artículos que no los mencionan; siempre hay una búsqueda de guías del síndrome principal (ventana de 8 años) y otra de exactitud de la prueba clave.
- **Prueba clave con números (§3.5):** la IA solo extrae sensibilidad y especificidad de un resumen recuperado; la página comprueba que la frase exista y calcula la probabilidad post-prueba.
- **Revisor más estricto:** recibe la evidencia y busca también citas desviadas, dosis sin verificar y recomendaciones que contradicen la situación del paciente.
- **Obligatorios del skill en la ficha:** interacciones con 5 o más fármacos, exposiciones, estado funcional, metas de atención y criterio paliativo; si faltan, se agregan como preguntas.
- Tablas sin barras exteriores, confianza global en una sola línea, `.nojekyll` para publicar sin Jekyll.

### Novedades de la versión 1.2

- **Enlace personal:** la dirección del Worker ya viene en el código. Basta abrir una vez `https://magic-myst.github.io/clinical-assistant/#k=SU-CODIGO` en cualquier computadora o celular: el código se guarda y desaparece de la barra de direcciones. En **Ajustes → Enlace personal** está el botón para copiarlo.
- **Revisión en tres capas (fase P7 del skill):**
  1. La página comprueba con código las citas (PMID/NCT), los cálculos (osmolaridad, conversiones, TFGe, FIB-4 a partir del texto), el nivel N de cada artículo y que todo "Descartado" cite textualmente un dato del caso.
  2. Un **segundo modelo de otra familia** (Qwen en Groq) revisa el análisis buscando datos inventados, términos mal usados, contradicciones con los cálculos, urgencias sin criterio y recomendaciones sin respaldo. Sus correcciones se aplican solo si la frase existe, y quedan **resaltadas**.
  3. Lo que no se pudo corregir aparece en "Revisión automática" como **por verificar**.
- **Imágenes con doble lectura (P2b):** ECG, hojas de laboratorio, radiografías o fotos clínicas (hasta 2). Dos modelos de visión distintos las describen por separado; la página muestra lo que coincide y marca lo que no coincide para que el médico lo revise. Si la imagen muestra datos del paciente, el análisis se detiene.
- **Seguimiento (P8):** el dato nuevo solo cambia lo que toca y se presenta como "antes → ahora".
- **Diseño nuevo** (Hallmark, tema Garden): letra de 20 px, tipografías alojadas en el propio sitio (no se consulta a Google).

### Protecciones del skill que conserva

- **Filtro de citas:** la IA solo puede citar artículos que la página recuperó. Cualquier PMID o NCT que no venga de la búsqueda se elimina automáticamente y se marca en rojo. Así se evita la falla más peligrosa: las referencias inventadas.
- **Privacidad:** antes de enviar el texto, la página borra CURP, RFC, teléfonos, correos, números de expediente o NSS y nombres precedidos de "Sr./Sra./paciente". Además pide confirmar que no se escribieron datos identificables.
- **Reglas de razonamiento** (en `js/prompts.js`): confianza calibrada con "cambiaría si…", diferencial con nombre, auditoría de "ya se descartó", reconstrucción antes de heredar un diagnóstico, residuo de hallazgos sin explicar, bisagras convertidas en árbol de decisión con un "mientras tanto" concreto, escala de novedad N0–N3, revisión de polifarmacia, proporcionalidad y contexto mexicano.
- **Alerta de urgencia:** si el caso describe una urgencia, el análisis se detiene hasta que el médico confirme que el paciente ya está atendido.

### Lo que no incluye (frente al skill en Claude)

Para caber en los límites gratuitos, el flujo de 8 fases se condensó en 2 llamadas a la IA. No incluye: análisis de imágenes, el ciclo de investigación diagnóstica profunda de 4 rondas, las 90 verificaciones de calidad ni la exportación a Word o PDF (en su lugar hay un botón para imprimir o guardar como PDF). Los modelos gratuitos razonan menos que Claude, así que los casos muy complejos siguen siendo mejores en el skill original.

---

## Instalación (≈30 minutos, todo gratis)

Se necesitan 3 cuentas: **Groq** (la IA), **Cloudflare** (guarda las claves) y **GitHub** (la página).

### 1. Clave de Groq (IA principal)
1. Cree una cuenta en <https://console.groq.com>.
2. Vaya a **API Keys → Create API Key** y copie la clave (empieza con `gsk_`). Guárdela; solo se muestra una vez.

### 2. Claves opcionales
- **OpenRouter** (respaldo cuando Groq está saturado): cree una cuenta en <https://openrouter.ai> y luego vaya a **Keys → Create key**. Los modelos gratuitos de OpenRouter pueden pasar por proveedores que guardan las consultas. Por eso la página quita los identificadores antes de enviar el texto. Si prefiere no usarlo, omita esta clave.
- **Gemini de Google** (revisor del consejo y segundo lector de imágenes, gratis y sin tarjeta): entre a <https://aistudio.google.com/apikey> con una cuenta de Google y dé clic en **Create API key**.
- **Mistral** (revisor del consejo, gratis y sin tarjeta; pide verificar un teléfono): cree una cuenta en <https://console.mistral.ai>, active el plan gratuito y vaya a **API Keys → Create new key**. En el plan gratuito Mistral puede usar las consultas para entrenar; en **Admin → Privacy** puede desactivarlo.
- **GPT gratuito por GitHub Models** (revisor 6): en GitHub, **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**; en **Permissions → Account permissions → Models** elija **Read-only**. Guárdelo en Cloudflare como `GITHUB_MODELS_TOKEN`.
- **IA de Cloudflare** (respaldo sin clave, 10,000 "neuronas" diarias): en el Worker, **Settings → Bindings → Add → Workers AI**, con el nombre `AI`.
- **NCBI** (sube el límite de PubMed de 3 a 10 consultas por segundo): en <https://www.ncbi.nlm.nih.gov/account/>, entre a **Account settings → API Key Management → Create**.

### 3. El Worker de Cloudflare (guarda las claves)
1. Cree una cuenta en <https://dash.cloudflare.com>.
2. Vaya a **Workers & Pages → Create → Create Worker**, póngale de nombre `asistente-clinico` y dé clic en **Deploy**.
3. Dé clic en **Edit code**, borre todo, pegue el contenido de `worker/worker.js` y dé clic en **Deploy**.
4. Vaya a **Settings → Variables and Secrets** y agregue lo siguiente (use el tipo **Secret** para las claves):

| Nombre | Valor |
|---|---|
| `ACCESS_CODE` | Un código que usted invente (p. ej. `Internista-2026!`). Su suegro lo escribirá una sola vez. |
| `GROQ_API_KEY` | La clave del paso 1 |
| `OPENROUTER_API_KEY` | (opcional) |
| `GEMINI_API_KEY` | (opcional, recomendado) |
| `MISTRAL_API_KEY` | (opcional, recomendado) |
| `GITHUB_MODELS_TOKEN` | (opcional, recomendado) |
| `NCBI_API_KEY` | (opcional) |
| `ALLOWED_ORIGIN` | La dirección de la página del paso 4, p. ej. `https://su-usuario.github.io` (sin nada después de `.io`) |

5. Copie la dirección del Worker, por ejemplo `https://asistente-clinico.su-usuario.workers.dev`.

### 4. La página en GitHub Pages
1. En GitHub, cree un repositorio nuevo (p. ej. `asistente-clinico`). Para usar Pages gratis el repositorio debe ser **público**. No pasa nada: las claves viven en Cloudflare, no en el código.
2. Dé clic en **Add file → Upload files** y arrastre todo el contenido de esta carpeta.
3. Vaya a **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `(root)` → Save**.
4. En 1 o 2 minutos la página estará en `https://su-usuario.github.io/asistente-clinico/`.

### Actualizar el Worker (cuando cambie `worker/worker.js`)
1. En Cloudflare abra el Worker → **Edit code**.
2. Abra `https://raw.githubusercontent.com/Magic-Myst/clinical-assistant/main/worker/worker.js`, copie todo (Ctrl+A, Ctrl+C) y péguelo en el editor reemplazando todo.
3. **Deploy**. Las variables y secretos se conservan.
4. Para la segunda lectura de imágenes y el respaldo de texto agregue el secreto `OPENROUTER_API_KEY`.

### 5. Conectar y probar
1. Abra la página y vaya a **⚙️ Ajustes**.
2. Pegue la dirección del Worker, escriba el `ACCESS_CODE`, dé clic en **Guardar** y luego en **Probar conexión**.
3. Debe aparecer "Conexión correcta". Arriba a la derecha dirá **IA conectada**.
4. En la computadora de su suegro: haga estos mismos ajustes una vez y agregue la página a favoritos. En el celular: menú del navegador → "Agregar a pantalla de inicio".

---

## Mantenimiento

**Si un modelo deja de funcionar** (los proveedores cambian sus modelos gratuitos), no hace falta tocar el código. En Cloudflare agregue la variable `PROVIDERS` y ajuste el campo `model` de la tarea que falle (`main` redacta, `verify` revisa, `vision_a` y `vision_b` leen imágenes). Solo hace falta poner las tareas que cambian:

```json
{
  "verify":   [{"name":"groq","url":"https://api.groq.com/openai/v1/chat/completions","key":"GROQ_API_KEY","model":"qwen/qwen3.8-27b","extra":{}}],
  "vision_a": [{"name":"groq","url":"https://api.groq.com/openai/v1/chat/completions","key":"GROQ_API_KEY","model":"qwen/qwen3.8-27b","extra":{}}]
}
```
En **Ajustes → Probar conexión** la página muestra qué modelo usa cada tarea.

Sirve cualquier proveedor compatible con el formato de OpenAI: agregue su clave como secreto con el nombre que ponga en `key`. Los modelos disponibles están en <https://console.groq.com/docs/models>.

**Límites gratuitos:** Groq limita los tokens por minuto. Un análisis de caso hace 2 llamadas; si la segunda choca con el límite, la página pasa a OpenRouter o espera sola los segundos necesarios y lo muestra en pantalla ("Límite gratuito: esperando 20 s").

**Editar las instrucciones clínicas:** están en `js/prompts.js`. Manténgalas cortas: cada palabra cuenta contra el límite gratuito.

**Pruebas** (opcional, para quien modifique el código):
```bash
npm i @xmldom/xmldom
node tests/run.mjs
```

## Créditos y licencia
Lógica clínica derivada de *clinical-assistant* v7.0 (CC-BY-4.0). Datos: NCBI PubMed, ClinicalTrials.gov (NLM) y Europe PMC (EMBL-EBI).

### 3.21: Vademécum por tipo de medicamento
- Ahora se puede buscar por tipo de medicamento: DPP-4, SGLT2, GLP-1, sulfonilureas, glitazonas, insulinas, estatinas, PCSK9, fibratos, IECA, ARA II, betabloqueadores, calcioantagonistas, diuréticos, antagonistas de mineralocorticoides, ACOD, heparinas, antiagregantes, IBP, AINE, quinolonas, macrólidos, cefalosporinas, benzodiacepinas, ISRS, corticosteroides, bifosfonatos, hipouricemiantes y antihistamínicos. Cada tipo se reconoce por la terminación oficial del nombre genérico o por la lista de sus miembros. Si el tipo no está en la lista, se busca la frase en el mecanismo de acción (Generalidades) del Compendio.
- Primero aparecen los medicamentos solos y después las combinaciones.
- También se puede elegir «Tipo de medicamento» en «Buscar por».

### 3.20: Novedades con resumen para presentaciones
- La búsqueda se traduce al inglés aunque sea una sola palabra en español sin acentos (antes «dislipidemia» se buscaba tal cual y casi no daba resultados).
- Se excluyen las fe de erratas y los avisos de corrección o retractación: no son estudios.
- El resumen con IA se genera solo, arriba de los resultados, con una sección nueva, «Para su presentación»: de 3 a 5 viñetas con la cifra clave copiada del resumen del artículo y su PMID, verificadas contra PubMed.

### 3.19: Vademécum centrado en México
- La ficha principal es la del **Compendio Nacional de Insumos para la Salud** (Consejo de Salubridad General, DOF): indicaciones, vía y dosis, contraindicaciones y precauciones, interacciones, efectos adversos, riesgo en el embarazo, generalidades y presentaciones con sus claves. Son 1,323 medicamentos: la versión 2025 más sus 16 actualizaciones hasta el 10/11/2026.
- **Se actualiza solo.** La tarea de GitHub `actualizar-vademecum.yml` corre cada lunes. Revisa el índice del DOF (con reintentos y una ventana de 60 días), lee cada actualización en HTML de sidof.segob.gob.mx y vuelve a armar `data/cnis.json`. Si el Consejo emite una versión completa nueva, la toma como base. Si algo falla, no publica y la página sigue con la última versión buena.
- Las bajas oficiales no borran el medicamento: se muestra el aviso "excluido del Compendio", con la fecha y el enlace al DOF.
- **Marcas:** se identifica la sal con el registro europeo (CIMA) o con la FDA, y se muestra la ficha mexicana de esa sal. El Visor de COFEPRIS tiene captcha, así que solo se enlaza; no se consulta automáticamente.
- **Consulta adicional:** la ficha de la FDA (oficial, en inglés: indicaciones, dosis, contraindicaciones, advertencias, efectos adversos, interacciones y embarazo) y la ficha técnica europea completa.
- La versión de la página (APP_VERSION) había quedado en "3.1"; ahora va al día y sirve para renovar en caché los datos del Compendio.

### 3.18 (Worker 1.24): Vademécum
- Sección nueva, Vademécum. Busca por nombre comercial, por sal o por indicación. Para la indicación usa el texto de la sección 4.1 de la ficha técnica, por código y sin IA. Muestra la ficha técnica oficial completa en español de CIMA (AEMPS), por secciones: indicaciones, dosis, contraindicaciones, advertencias, interacciones, embarazo, efectos adversos y sobredosis. El HTML se limpia antes de mostrarlo. Incluye enlaces a la ficha completa, al PDF, a CIMA y al Visor de Registros Sanitarios de COFEPRIS.
- Los resultados se agrupan por sal; el representante de cada grupo es la marca de referencia comercializada.
- Correlación: en Analizar caso y en Seguimiento, cada fármaco mencionado se vuelve un enlace al Vademécum, con una fila de accesos directos antes del análisis. La ficha de la FDA de la Biblioteca enlaza a la ficha en español.
- El Worker agrega `/api/cima-buscar` (CIMA pide POST para buscar dentro de la ficha) y permite cima.aemps.es en el proxy.
- Las pestañas van en su propia fila en todas las pantallas, para que ninguna quede oculta.
- Límite: no hay una fuente oficial gratuita con las marcas y la IPP de México. Las marcas solo mexicanas se buscan por su sal.

### 3.17: Biblioteca ordenable y cifras en español
- Biblioteca: los artículos de PubMed se pueden ordenar por tipo de estudio (como antes), por los más recientes, por los más citados o por los más influyentes para su edad (RCR de NIH iCite).
- Las "cifras para diapositivas" llegan traducidas al español médico en una sola consulta por búsqueda. Una traducción se acepta solo si conserva exactamente las mismas cifras que el original; si no, se queda en inglés. Debajo de cada traducción se muestra el original. Funciona también en Novedades.
- Corrección: las cifras ya no se cortaban dentro del paréntesis (antes se perdía el valor de p tras "95% CI …;").

### 3.16 (Worker 1.23): uso de hoy
- Ajustes → "Uso de hoy": por modelo, las consultas que salieron bien, las que chocaron con el límite y las que dieron error; los tokens; las neuronas de Cloudflare (estimadas con su tabla de precios); lo que Groq informa que queda; y qué función del consejo cubre cada modelo. El conteo lo lleva el Worker en su caché y es aproximado.
- NVIDIA (catálogo real de la cuenta): Mistral Large 4 en diagnóstico, Kimi K3.1 Pro en decisión, MiniMax M3.1 o Step 5 en integridad. GLM 5.3 es el respaldo.
- Qwen en Cloudflare cuesta unas 680 neuronas por revisión: deja de ser revisor fijo y queda solo como último respaldo.
- Aviso de capacidad: si una función la cubrió un modelo de respaldo que no pasó el examen, el análisis lo dice y sugiere repetirlo cuando se renueven las cuotas.

### 3.15 (Worker 1.22)
- La cuenta de NVIDIA no tiene DeepSeek ni Kimi (19 modelos). Por eso los puestos de NVIDIA toman el primer modelo grande que exista, en este orden: DeepSeek, luego Qwen grande, luego GLM; Kimi, luego Mistral Large / Llama 405B / Maverick, luego GLM. Nemotron no entra. Se agrega un sexto puesto de NVIDIA en lugar del segundo Qwen. "Probar conexión" muestra la lista de modelos de la cuenta.
- Cuota diaria de Cloudflare (10 000 neuronas): cuando se agota, Cloudflare se salta hasta las 18:00 (hora del centro de México) y la página lo explica en lugar de mostrar errores.
- Examen: si una tarea responde con un modelo de respaldo distinto, sus casos se reinician, para no mezclar modelos. Se descartan los resultados de hoy de las tareas c a f, que mezclaron el Worker viejo y el nuevo.

### 3.14 (Worker 1.21): consejo de cinco modelos fuertes
- Se retiran del consejo Nemotron, Mistral Small, GPT-OSS 20B, Llama 4 Scout y los "gratuitos al azar" de OpenRouter. Si un modelo fuerte falla, su lugar queda vacío y se avisa: mejor un hueco que una voz que objeta en falso.
- El consejo queda así: Qwen 3.8 en Groq (seguridad), Gemini Flash-Lite (farmacología), GPT-OSS 120B (evidencia), DeepSeek V3.2 por NVIDIA (diagnóstico), Kimi K2 por NVIDIA (decisión) y Qwen 3.8 en Cloudflare (integridad). GLM 4.7 es el respaldo de los dos de NVIDIA.
- Se agrega NVIDIA (build.nvidia.com) con la clave `NVIDIA_API_KEY`, que vence a los 6 meses (la actual vence el 3 de junio de 2027). El catálogo se consulta cada 6 h y el tiempo de espera es de 90 s. El límite es de 40 solicitudes por minuto.
- Un mismo modelo puede cubrir dos funciones: sus observaciones cuentan, pero en el consenso vota una sola vez. El redactor se reconoce aunque llegue por otro proveedor.
- Los resultados del examen y la asignación de los puestos que cambiaron se descartan solos (consejo v2). Se conservan los de Qwen y Gemini.

### 3.13
- Dos casos de farmacología fina en el examen: sitagliptina sin ajuste a TFGe 38; metformina a 2000 mg/día con TFGe 30 a 45; alopurinol con azatioprina; trimetoprim-sulfametoxazol con warfarina sin vigilar el INR. Incluyen trampas correctas, como dapagliflozina con TFGe 38 o simvastatina 20 mg con amlodipino. En total son 12 casos y 35 errores.
- El examen alimenta la reputación **por modelo**, porque cuando un modelo falla responde otro. El veto clínico de una sola voz exige ahora una reputación ≥ 0.6 en ese tema: un modelo con muchas objeciones falsas ya no corrige solo.

### 3.12: biblioteca académica (Worker 1.20 opcional)
- **Revistas de primer nivel:** lista curada de más de 50 revistas (NEJM, Lancet, JAMA, BMJ, Ann Intern Med, Mayo Clin Proc, Cochrane, Diabetes Care, Lancet Diabetes Endocrinol, J Hepatol, Kidney Int, Circulation, J Clin Oncol, entre otras), con un grupo de búsqueda propio y una marca en cada artículo. Las revistas mexicanas indexadas se marcan aparte. A igual diseño, la revista de primer nivel va primero, también en el análisis de casos.
- **Impacto verificable:** citas y RCR (índice de citación normalizado por campo) de NIH iCite, con respaldo en el conteo de citas de Europe PMC.
- **Cada artículo es verificable:** PMID, DOI, texto completo gratuito en PMC si existe, autor institucional de las guías y fecha de ingreso a PubMed. Cada búsqueda trae un enlace para abrirla tal cual en PubMed.
- **Para presentaciones:** cita Vancouver (ICMJE/NLM) en un clic, cifras textuales del resumen (HR, IC 95 %, %, p) copiadas tal cual y sin IA, y "Mi selección" exportable como lista Vancouver, .ris (Zotero, EndNote, Mendeley) o .bib.
- **Novedades:** ventana de 3 a 24 meses por fecha de ingreso a PubMed, de lo más reciente a lo más antiguo: guías primero, luego revistas de primer nivel, luego el resto. Muestra "hace X días". **"Revisar todos mis temas guardados"** muestra en un clic lo nuevo de cada tema desde la última consulta.
- Worker 1.20 (opcional): agrega iCite y OpenAlex al proxy de respaldo; la página los consulta directo.

### 3.11
- El examen tiene 4 casos difíciles más (G a J), con 12 errores sutiles: omeprazol con clopidogrel; ibuprofeno con IECA y diurético; anemia ferropénica llamada "de enfermedad crónica" y sin estudio endoscópico; meta de HbA1c < 6.5 % y glibenclamida en una adulta mayor frágil con hipoglucemias; hipotiroidismo subclínico llamado "franco"; citas con la cifra cambiada. También tiene frases correctas que parecen error, para medir quién objeta de más. En total son 10 casos y 31 errores.
- Los puntajes con pocos casos se suavizan: 1 de 1 ya no cuenta como perfecto.
- Se asigna aunque falten modelos. Los que no terminaron parten de 0.4, y seguridad y farmacología pesan ×1.5 (diagnóstico ×1.2), así que las funciones críticas quedan con modelos medidos.

### 3.10: revisores según su capacidad
- Las seis funciones del consejo (integridad, seguridad, evidencia, farmacología, diagnóstico y decisión) se asignan a los modelos según un **examen de revisores**: 6 casos de medicina interna con 19 errores sembrados, de 3 a 4 por tema, y 36 consultas. Cada modelo revisa cada caso; se mide por tema cuántos errores encuentra y cuántas objeciones falsas hace (puntaje = encontrados / (encontrados + omitidos + ½·falsos)). La asignación maximiza el total. Está en Ajustes → Revisores del consejo y continúa donde se quedó si se interrumpe.
- Antes del examen se usa una asignación inicial razonable: farmacología a Gemini, seguridad a Qwen 3.8, evidencia a GLM, diagnóstico a Llama 3.3 o Nemotron, decisión a Mistral e integridad a Llama 4.
- **Reputación por uso real**, sin consultas extra. Cuentan como ciertas las objeciones que coinciden con otro revisor o con el código, o que la junta acepta. Cuentan como falsas las que el código refuta o la junta rechaza. Un modelo con mala reputación en un tema ya no puede corregir solo con el veto clínico.
- No requiere cambiar el Worker.

### 3.9
- Correcciones a partir del resultado real de la 3.8. Los datos críticos faltantes se piden en paralelo y ya no son la raíz del árbol: la próxima decisión es la prueba de la hipótesis prioritaria.
- La ruta "si persiste la sospecha" solo se agrega tras una prueba de imagen, y la regla de cetoacidosis ya no modifica las filas de tabla.
- Candado de dosis por cifra y no por línea: retira la glargina y la lispro sin respaldo, no confunde mg/dL con una dosis, respeta las cifras ya marcadas, limpia repeticiones y marca los volúmenes de líquidos.
- Las citas vacías ("PMID N1", "cita de referencia") se reemplazan por "sin cita verificable".
- Resumen: la probabilidad se lee solo de su columna, "Problemas activos" muestra problemas clínicos y no motivos de búsqueda, y "Pedir ya, en paralelo" se separa de la prueba diagnóstica.

### 3.8: seguridad clínica (a partir de la auditoría externa)
- **Sin porcentajes inventados:** el diferencial usa probabilidad relativa (Más probable / Posible / Menos probable). Solo hay % cuando la página lo calcula con Bayes desde un estudio citado. La confianza global va en tres ejes, calculados por la página: necesidad de investigar, confirmación diagnóstica y suficiencia de datos.
- **Desconocido ≠ ausente:** "sin fiebre" sin dato en el caso se convierte en "fiebre no reportada", y un descarte que se apoyaba en eso se reabre.
- **Datos críticos faltantes por reglas fijas:** cetoacidosis (pH, bicarbonato, cetonas en sangre), colestasis (bilirrubina directa, biometría, coagulación), signos vitales.
- Cetoacidosis no se descarta sin esos datos. No hay esquema oncológico antes de la histología. Si la TC sale negativa con sospecha maligna, la página agrega la ruta de ecoendoscopia o RM con CPRM.
- **Dosis sin respaldo: se retira la cifra.** Las metas y los umbrales se conservan con «verificar en guía/IPP».
- **Consejo por funciones:** integridad de datos, seguridad, evidencia, farmacología, diagnóstico y decisión, con los mismos modelos gratuitos. Hay dos tipos de error nuevos: omisión peligrosa y contraindicación. **Veto clínico:** un error grave de una sola voz se corrige si la página lo verifica.
- **Objeciones falsas de los revisores** (por ejemplo, "el resumen no dice 94 %" cuando dice 0.94, o "la creatinina no está en el artículo" cuando es un dato del caso) se descartan por código. Una corrección por cita nunca borra contenido clínico.
- Las cifras de las bandas de confianza y los valores del paciente ya no se toman como datos atribuidos al artículo.
- **Resumen para decidir** al inicio: alertas, problemas activos, próxima decisión, diferencial con la prueba que lo separa, datos críticos que faltan y confianza en tres ejes. El razonamiento, la evidencia y la auditoría quedan en secciones plegables.
- La evidencia de los patrones clínicos se elige primero. Ninguna búsqueda trae IA experimental, radiómica ni biopsia líquida, y las cohortes sin tipo en PubMed se reconocen por el resumen.
- Un redactor de respaldo igual de fuerte (GPT-OSS 120B en otro proveedor) ya no cuenta como capacidad reducida.

### Worker 1.19
- Consejo armado con la prueba real de modelos del 2 de diciembre de 2026: Cloudflare retiró DeepSeek, Kimi, Nemotron y QwQ el 20 de noviembre. Revisores: Qwen (Groq/Cloudflare), Google (Gemini/Gemma 4), Zhipu (GLM 4.7), Mistral Small 3.1, NVIDIA Nemotron o Baidu ERNIE (OpenRouter, con respaldo Llama 3.3) y Meta Llama 4 Scout (con respaldo GPT-OSS 20B).

### 3.7 (Worker 1.18)
- Worker: un modelo de Cloudflare retirado o inexistente se recuerda 24 h y se salta sin gastar tiempo. Cada familia tiene varios nombres de modelo y respaldos gratuitos. "Probar conexión" hace una prueba real de cada modelo de Cloudflare y dice cuáles responden.
- El acta del consejo dice qué modelos fallaron antes de que respondiera cada revisor.
- Una corrección sin texto nuevo ya no borra recomendaciones: solo se borran datos inventados o contradicciones con un cálculo. Lo demás se marca «verificar en guía/IPP».
- Si la respuesta se corta y la continuación reinicia una tabla, la parte repetida se elimina.
- Candado de dosis y metas ampliado: guiones especiales, umbrales con comparador (< 180 mg/dL) y metas nutricionales (proteína g/kg/día).
- La ficha lee los datos pendientes también de tablas, y los hallazgos sin explicar de la auditoría.
- Búsquedas por patrón sin IA experimental, biopsia líquida ni hepatología genética, pediátrica o quirúrgica. La búsqueda de la ADA apunta a los capítulos de tratamiento, metas, hospital y adultos mayores.
- Nueva verificación por código: alegar insuficiencia renal con una TFGe calculada ≥60 es una contradicción.
- Diferencial: las bandas son probabilidades. Si compiten, casi siempre solo una es ≥60% y las demás son Muy baja.

### 3.6 (Worker 1.17)
- **Evidencia sin depender de la IA:** la página detecta por código los patrones clínicos del caso (diabetes que empeora con pérdida de peso, colestasis, obstrucción biliar, diabetes descontrolada, crisis hiperglucémica, pérdida de peso, hígado graso, ERC, pancreatitis, sulfonilurea en adulto mayor, dislipidemia). Para cada uno lanza búsquedas de PubMed ya probadas, incluido el Estándar de Atención de la ADA. Nunca se busca con el texto crudo del caso.
- Pertinencia más estricta: sin términos definidos, un artículo debe mencionar al menos dos palabras clave de su búsqueda. Los artículos que pasan al análisis se reparten por turnos entre las búsquedas.
- La estructura del caso tiene más espacio. Si el JSON llega cortado, se rescata lo que alcanzó a llegar.
- Ficha completa aunque la estructura falle: los datos pendientes, los hallazgos sin explicar y la prueba clave se toman del análisis revisado o del patrón detectado.
- Candado de dosis y metas: toda dosis o meta numérica nueva en junta, plan o curso sin cita recibe «(verificar en guía/IPP)» por código.
- Worker 1.17: el consejo usa Workers AI (DeepSeek V4, Kimi K2.6, GLM 4.7, Nemotron 3, Gemma 4, Mistral Small, GPT-OSS, Llama 4) en lugar de GitHub Models, que no responde. El redactor ya no intenta Gemini Pro, que daba 404.

### 3.5
- Corregido un error de clasificación que venía desde versiones antiguas: las revisiones narrativas y los reportes de caso salían como "Otro diseño, sin clasificar". Además, las guías y consensos que PubMed indexa como "Review" se reconocen por el título.
- Las frases que cita la revisión automática ya no se cortan a la mitad de un número, así que corregirlas no deja basura en el texto, como "(PMID …).78])".
- Calibración: la página señala un diferencial ordenado al revés de su confianza. La junta separa la probabilidad clínica de un diagnóstico del nivel de la evidencia, que limita las recomendaciones.
- "63 a ños" se muestra como "63 años".

### 3.4
- Topes de tiempo en el consejo de revisión: citas 2 min, revisores 7 min, réplica 2.5 min. Un revisor que no responde a tiempo se omite, se entrega el análisis y el aviso de capacidad lo indica. Antes podía quedarse reintentando más de una hora.
- Los revisores que fallan se reintentan en paralelo, no uno por uno, y solo si queda tiempo.

### 3.3
- La memoria solo guarda respuestas utilizables: JSON legible y, en el paso que estructura el caso, con diferencial y fármacos. Una estructura incompleta ya no se repite desde la memoria.
- Respaldo por código: si la IA no lista los fármacos del caso, la página los extrae del texto (nombre + dosis) con su genérico en inglés, para que corran fichas FDA e interacciones. Los valores de laboratorio (mg/dL) no cuentan como fármacos.
- Se excluyen estudios veterinarios (perros, gatos, equinos, bovinos…) de la evidencia.

