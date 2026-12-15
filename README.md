# Maldita Conducta POS

Caja registradora y gestión para Maldita Conducta, un café speakeasy de concepto industrial. El nombre es provisional. Este repositorio es el frontend. El backend es `backend_engineer/apis/maldita_conducta_api` (FastAPI + PostgreSQL), y su README explica cómo correr todo con Docker.

Hecho con React 18, Vite y TypeScript. Los íconos son de [Lucide](https://lucide.dev/icons/).

## Correr

```bash
cd app
npm install
npm run dev      # http://localhost:5173; /api va a la API local en el puerto 8001
npm test         # reglas de negocio (Node 23.6 o superior)
npm run build    # el dist que sirve nginx
TEST_DATABASE_URL=postgresql+psycopg://postgres:test@localhost:55433/mc_test npm run e2e   # Playwright, ver abajo
```

`npm run e2e` recorre la app en Chrome contra una API de pruebas. `e2e/api.sh` la levanta en el puerto 8001 sobre una base vacía, con los datos del demo y el admin `1111`. Necesita el Postgres de pruebas del README de la API y nunca toca la base del servidor.

Para entrar, el primer admin usa el PIN que imprimió el seed. El resto del personal se crea en Personal: el sistema genera cada PIN, lo muestra una sola vez y nunca repite uno que ya tenga otra persona. Si alguien lo olvida, el admin le genera uno nuevo. Para cambiar de rol, toca Salir y entra con otro PIN.

## Secciones

| Sección | Para qué sirve |
|---|---|
| Salón | Plano de mesas. Al tocar una mesa se abre su cuenta. El admin agrega, quita y mueve mesas |
| Cuentas | Cuentas abiertas y cerradas, con hora de apertura, último envío, cierre, quién las gestionó y cuánto duraron |
| Caja | Apertura con base, ventas por método de pago y cierre con alerta si falta la base |
| Menú y recetas | Productos, recetas y subrecetas, costo y margen. Barra bloquea productos agotados o los pone en conteo |
| Inventario | Insumos, ajustes manuales y movimientos |
| Compras | Subir la factura del proveedor (XML) para sumar o crear insumos en el inventario |
| Facturación | Tiquetes POS y facturas electrónicas emitidas, reimpresión y anulación |
| Reportes | Ventas, ganancias, pérdidas (anulaciones, mermas, descuadres) y exportar la sección como imagen |
| Personal | Empleados, PIN generados por el sistema y registro de entradas y salidas |
| Permisos | El admin da y quita permisos a cada rol |
| Convenios | Descuentos por acuerdo (de prueba) |
| Ajustes | Datos de la empresa, impuesto, numeración, categorías, métodos de pago y respaldo. Solo el admin, sin excepción |

Dentro de una cuenta se agregan productos con cantidad y comentario. Desde ahí se envía la comanda a cocina y barra, se imprime la precuenta, se separa la cuenta o se divide el pago, y se cobra y cierra. Cuando se cierran sus cuentas, la mesa queda libre.

## Estructura

```
app/src/
  types.ts     contrato de datos: las mismas entidades que expone la API
  logic.ts     reglas puras (recetas y subrecetas, totales, división de pagos, cuadre de caja)
  store.ts     estado y acciones, sincronizados con la API. También la regla de permisos (can)
  config.ts    nombre de la app, permisos por defecto (copiados en la API), íconos de categoría, plantillas del local
  e2e/         pruebas de interfaz con Playwright
  styles.css   paleta y estilo (tokens en :root)
  ui.tsx       piezas compartidas: ventana modal, teclado de PIN, tickets, barras
  screens/     una pantalla por sección
docs/
  REQUISITOS.md      las notas originales organizadas, estado de cada punto y preguntas abiertas
  INTEGRACIONES.md   investigación: DIAN, impresoras, Power BI, datáfonos
  ejemplo-factura-proveedor.xml   para probar la sección Compras
```

## Cómo habla con la API

Las pantallas solo llaman funciones de `store.ts`. Cada acción se aplica primero en pantalla y luego se manda a la API en orden. Lo que se escribe tecla a tecla (nombres, comentarios, ajustes) se manda cuando la persona para de escribir. La API valida permisos y reglas. Si rechaza algo, sale el aviso y se recarga el estado del servidor.

- Cada 3 s se piden los cambios de los demás dispositivos (`/sync?since=N`).
- Cobrar, anular, abrir y cerrar caja, compras y personal esperan la respuesta de la API: la numeración y los PIN los valida ella.
- `VITE_API_URL` cambia la dirección de la API. Sin ella, la app usa `/api` en el mismo dominio, como queda con nginx.
- GitHub Pages: el workflow compila con la variable `API_URL` del repositorio (por ejemplo `https://<máquina>.ts.net:10000/api`). Ese origen debe estar en `CORS_ORIGINS` de la API.

### Sin conexión

Si se cae la red (o la API), la app sigue funcionando en cada tablet y un aviso arriba dice cuántos cambios esperan:

- Se pide, se envía la comanda (imprime igual), se cobra y se abre o cierra caja. El cobro entrega un comprobante provisional, y la factura con su número la emite la API al volver la red. Se reimprime en Facturación.
- Lo pendiente queda guardado en el dispositivo (localStorage), aunque se recargue la página o se apague la tablet. La app abre sin red gracias al service worker (`public/sw.js`).
- Sin red puede entrar quien ya haya entrado antes en ese dispositivo. Una anulación con PIN de otra persona solo se acepta si es un admin que ya entró en esa tablet. El personal no se edita sin red.
- Al volver la red, la cola se manda sola, en orden y con la hora real de cada acción. Lo que la API rechace aparece en un aviso rojo para revisarlo con el admin.
- Mientras no hay red, cada tablet solo ve lo suyo: el conteo de un producto no se puede garantizar entre tablets, y si se vende de más, el conteo queda en 0.

### QR del menú

Ajustes muestra el QR para imprimir y poner en las mesas. Abre `#menu`: el menú con precios para el cliente, sin entrar a la app. El QR no sirve para entrar.

Lo que falta está en el README de la API, en Pendiente. La impresión directa es lo siguiente.

## Cambios rápidos

- Nombre de la app: `APP_NAME` en `config.ts` y el `<title>` de `index.html`.
- Colores: variables de `:root` en `styles.css`.
- Permisos de cada rol: sección Permisos dentro de la app. Los valores de fábrica están en `DEFAULT_PERMS` (`config.ts`), y lo que ningún rol puede recibir, en `ADMIN_ONLY`.
- Íconos de categoría: `CATEGORY_ICON` en `config.ts`, con nombres de Lucide.
- Categorías, métodos de pago, impuesto y prefijo de factura: sección Ajustes.

## Publicar

`.github/workflows/deploy.yml` corre las pruebas, compila y publica en GitHub Pages con cada push a `main`. También se puede lanzar a mano desde la pestaña Actions. Si una prueba falla, no publica.

Una sola vez, en el repositorio: Settings → Pages → Source: **GitHub Actions**. La URL queda como `https://<usuario>.github.io/<repo>/`.
