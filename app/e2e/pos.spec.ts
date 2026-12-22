import { expect, test, type Page } from '@playwright/test'

const API = `http://localhost:${8001 + Number(process.env.E2E_SLOT ?? 0)}`
let admin = ''
// los PIN los genera la API al crear a cada persona
const pins: Record<string, string> = {}

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin}` }, body: body && JSON.stringify(body) })
  return res.status === 204 ? undefined : res.json()
}

test.beforeAll(async () => {
  admin = (await (await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"pin":"111111"}' })).json()).token
  pins.mateo = (await api('PUT', '/users/mateo', { id: 'mateo', name: 'Mateo', role: 'mesero', newPin: true })).pin
  pins.andres = (await api('PUT', '/users/andres', { id: 'andres', name: 'Andrés', role: 'barra', newPin: true })).pin
})
// cada prueba trabaja con la caja abierta, salvo la que revisa qué pasa con la caja cerrada (409 si ya estaba abierta)
test.beforeEach(async ({}, info) => { if (!info.title.includes('caja cerrada')) await api('POST', '/cash/open', { base: 100000 }) })

test('con la caja cerrada no se abren cuentas: el salón avisa y lleva a abrirla', async ({ page }) => {
  await enter(page, '111111')
  await expect(page.getByText('La caja está cerrada.')).toBeVisible()
  await openTable(page, 'M1')
  await expect(page.getByRole('status').filter({ hasText: 'ábrela en Caja' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Salón' })).toBeVisible() // no entró a ninguna cuenta
  await page.getByRole('button', { name: 'Abrir caja' }).click()
  await expect(page.getByRole('heading', { name: 'Abrir caja', level: 1 })).toBeVisible()
})

async function enter(page: Page, pin: string) {
  await expect(async () => {
    await page.goto('/')
    await page.keyboard.type(pin) // el teclado de PIN escucha las teclas
    await expect(page.getByRole('navigation', { name: 'Secciones' })).toBeVisible()
  }).toPass({ timeout: 80_000, intervals: [10_000] }) // las pruebas entran seguido y la API limita los ingresos por minuto
}

const openTable = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^Mesa ${name},`) }).click()
// la vista de impresión tiene la X y el botón Cerrar
const closePrint = (page: Page) => page.getByRole('dialog').getByText('Cerrar', { exact: true }).click()
const confirmPay = async (page: Page) => {
  // ningún pago trae método marcado: los que falten, en efectivo
  await page.getByRole('group', { name: 'Método del pago 1' }).waitFor()
  for (const g of await page.getByRole('group', { name: /^Método del pago/ }).all())
    if (!(await g.locator('[aria-pressed=true]').count())) await g.getByRole('button', { name: 'Efectivo' }).click()
  await page.getByRole('button', { name: /^Cobrar \$/ }).click()
  await page.getByRole('button', { name: /Sí, confirmar pago/ }).click()
}
const product = (page: Page, name: string) => page.locator('button.prod', { hasText: name })

test('un PIN equivocado no entra', async ({ page }) => {
  await page.goto('/')
  await page.keyboard.type('000000')
  await expect(page.getByRole('status')).toHaveText('Contraseña incorrecta')
  await expect(page.getByRole('navigation', { name: 'Secciones' })).toHaveCount(0)
})

test('el mesero pide, envía y cobra; la mesa queda libre', async ({ page }) => {
  await enter(page, pins.mateo)
  await expect(page.getByRole('button', { name: 'Caja' })).toHaveCount(0) // el mesero no ve la caja
  await openTable(page, 'M1')
  await product(page, 'Capuccino').click()
  await product(page, 'Capuccino').click()
  await page.getByPlaceholder(/Comentario/).fill('leche de avena')
  await page.getByRole('button', { name: /^Enviar pedido/ }).click()
  await expect(page.getByText('COMANDA BARRA').first()).toBeVisible()
  await expect(page.getByText('» leche de avena').first()).toBeVisible() // el comentario salió en la comanda
  await closePrint(page)

  await api('PUT', '/settings', { nequi: '3001234567' })
  await page.getByRole('button', { name: /Cobrar y cerrar cuenta/ }).click()
  const method1 = page.getByRole('group', { name: 'Método del pago 1' })
  await expect(page.getByText('3001234567')).toHaveCount(0) // el número solo sale con transferencia
  await method1.getByRole('button', { name: 'Transferencia' }).click()
  await expect(page.getByText('3001234567')).toBeVisible()
  await expect(page.getByText(/Pide al cliente transferir/)).toBeVisible()
  await method1.getByRole('button', { name: 'Efectivo' }).click()
  await page.getByRole('button', { name: 'Dividir el pago' }).click() // un nivel más adentro
  await page.getByRole('button', { name: '2 partes' }).click()
  await confirmPay(page)
  await expect(page.getByRole('status')).toHaveText('Mesa M1: cuenta cerrada')
  await closePrint(page) // factura impresa
  await expect(page.getByRole('button', { name: /^Mesa M1, libre/ })).toBeVisible()

  const { data } = await api('GET', '/sync')
  const invoice = data.invoices.at(-1)
  expect(invoice).toMatchObject({ total: 17000, payments: [{ amount: 8500 }, { amount: 8500 }] })
  const line = data.accounts.find((a: { id: string }) => a.id === invoice.accountId).lines[0]
  expect(line).toMatchObject({ name: 'Capuccino', qty: 2, comment: 'leche de avena', status: 'sent' })
})

test('lo que bloquea barra le llega al mesero en otra tablet', async ({ browser }) => {
  const barra = await (await browser.newContext()).newPage()
  const mesero = await (await browser.newContext()).newPage()
  await enter(barra, pins.andres)
  await enter(mesero, pins.mateo)
  await openTable(mesero, 'M2')
  await mesero.locator('.cats button', { hasText: 'Postres' }).click()
  await expect(product(mesero, 'Brownie')).toBeEnabled()

  await barra.getByRole('button', { name: 'Menú y recetas' }).click()
  await barra.getByRole('row', { name: /Brownie/ }).first().getByRole('button', { name: 'Disponible' }).click()
  await expect(product(mesero, 'Brownie')).toBeDisabled({ timeout: 8000 }) // llega con la sincronización (cada 3 s)
  await expect(product(mesero, 'Brownie')).toContainText('Agotado')
})

test('anular lo enviado pide el PIN de un admin', async ({ page }) => {
  await enter(page, pins.mateo)
  await openTable(page, 'M3')
  await product(page, 'Espresso').click()
  await page.getByRole('button', { name: /^Enviar pedido/ }).click()
  await closePrint(page)

  await page.getByRole('button', { name: 'Anular', exact: true }).click()
  const prompt = page.getByRole('dialog', { name: 'Anular producto' })
  for (const k of '111111') await prompt.locator('.keypad').getByRole('button', { name: k, exact: true }).click() // sin motivo
  await expect(page.getByRole('status')).toHaveText('Escribe el motivo de la anulación')
  await expect(prompt.getByRole('alert')).toHaveText('Escribe el motivo antes del PIN')
  await prompt.getByLabel('Motivo').fill('error de digitación')
  for (const k of pins.mateo) await prompt.locator('.keypad').getByRole('button', { name: k, exact: true }).click()
  await expect(prompt.getByText('PIN sin permiso de anulación')).toBeVisible()
  for (const k of '111111') await prompt.locator('.keypad').getByRole('button', { name: k, exact: true }).click()
  await expect(prompt).toHaveCount(0)
  await expect(page.getByRole('status')).toHaveText('Anulación registrada')

  const { data } = await api('GET', '/sync')
  expect(data.voids.at(-1)).toMatchObject({ by: 'admin', requestedBy: 'mateo', reason: 'error de digitación', amount: 5000 })
})

test('el último producto pedido desde dos tablets a la vez: solo una se lo lleva', async ({ browser }) => {
  await api('PUT', '/products/croissant/count', { count: 1 })
  const [a, b] = await Promise.all([1, 2].map(async () => (await browser.newContext()).newPage()))
  pins.sofia = (await api('PUT', '/users/sofia', { id: 'sofia', name: 'Sofía', role: 'mesero', newPin: true })).pin
  await enter(a, pins.mateo); await enter(b, pins.sofia)
  await openTable(a, 'M5'); await openTable(b, 'M6')
  for (const p of [a, b]) {
    await p.locator('.cats button', { hasText: 'Comidas' }).click()
    await expect(product(p, 'Croissant')).toContainText('Quedan 1')
  }
  await Promise.all([product(a, 'Croissant').click(), product(b, 'Croissant').click()])

  // una de las dos recibe el aviso y la línea desaparece de su pantalla
  await expect(async () => {
    const lines = await Promise.all([a, b].map((p) => p.locator('.line').count()))
    expect(lines.sort()).toEqual([0, 1])
  }).toPass({ timeout: 8000 })
  const { data } = await api('GET', '/sync')
  const reserved = data.accounts.flatMap((x: { lines: { productId: string; qty: number }[] }) => x.lines).filter((l: { productId: string }) => l.productId === 'croissant')
  expect(reserved).toHaveLength(1)
})

test('sin red se pide, se cobra y hasta se recarga la página; al volver la red todo llega a la API', async ({ browser }) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  await enter(page, pins.mateo) // entra con red una vez: así el dispositivo reconoce su PIN sin conexión
  await page.waitForFunction(() => navigator.serviceWorker.controller) // la app ya quedó guardada

  await context.setOffline(true)
  const before = Date.now()
  await openTable(page, 'M7')
  await page.locator('.cats button', { hasText: 'Postres' }).click()
  await product(page, 'Cheesecake').click()
  await page.getByRole('button', { name: /^Enviar pedido/ }).click()
  await expect(page.getByText('COMANDA COCINA').first()).toBeVisible() // la comanda sale igual
  await closePrint(page)
  await expect(page.getByText('Sin conexión.')).toBeVisible()

  await page.getByRole('button', { name: /Cobrar y cerrar cuenta/ }).click()
  await confirmPay(page)
  await expect(page.getByText('COMPROBANTE PROVISIONAL (sin conexión)').first()).toBeVisible()
  await closePrint(page)

  // la tablet se recarga sin red: la app abre desde el dispositivo, con la sesión y los cambios pendientes
  await page.reload()
  await expect(page.getByText(/Sin conexión\..*cambio\(s\) guardados/)).toBeVisible()
  // y otra persona puede entrar sin red con su PIN (ya entró antes en este dispositivo)
  await page.getByRole('button', { name: 'Salir' }).click()
  await page.keyboard.type(pins.mateo)
  await expect(page.getByRole('navigation', { name: 'Secciones' })).toBeVisible()

  await context.setOffline(false)
  await expect(page.getByText('Sin conexión.')).toHaveCount(0, { timeout: 15000 })
  await expect(async () => {
    const { data } = await api('GET', '/sync')
    const invoice = data.invoices.find((i: { tableName: string }) => i.tableName === 'M7')
    expect(invoice).toMatchObject({ total: 14000, number: expect.stringMatching(/^MC-\d+$/) })
    const account = data.accounts.find((x: { id: string }) => x.id === invoice.accountId)
    expect(account.status).toBe('paid')
    // la hora guardada es la de cuando se pidió, no la de cuando volvió la red
    expect(Math.abs(+new Date(account.lines[0].sentAt) - before)).toBeLessThan(15000)
  }).toPass({ timeout: 15000 })
  await expect(page.getByText('no se pudieron guardar')).toHaveCount(0)
})

for (const reducedMotion of ['no-preference', 'reduce'] as const)
  test(`al entrar primero se ve el saludo y después la app (movimiento: ${reducedMotion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion, colorScheme: reducedMotion === 'reduce' ? 'dark' : 'light' })
    await page.setViewportSize({ width: 360, height: 740 })
    await page.clock.setSystemTime(new Date(2026, 11, 21, 15, 0))
    // anota, en cada cuadro con la app montada, qué tan opaco está el saludo
    await page.addInitScript(() => {
      const seen: number[] = []
      Object.assign(window, { seen })
      const look = () => {
        const w = document.querySelector('.welcome')
        if (document.querySelector('.side')) seen.push(w ? +getComputedStyle(w).opacity : 0)
        requestAnimationFrame(look)
      }
      look()
    })
    await enter(page, '111111')
    const saludo = page.locator('.welcome')
    await expect(saludo).toHaveText('Buenas tardesDueñoSuerte en este inicio de turno')
    await page.waitForTimeout(500)
    await page.screenshot({ path: `test-results/bienvenida-${reducedMotion}.png` })
    const seen = await page.evaluate(() => (window as unknown as { seen: number[] }).seen)
    expect(seen.length).toBeGreaterThan(5)
    expect(Math.min(...seen)).toBe(1) // nunca se vio la app antes ni a través del saludo
    await expect(saludo).toHaveCount(0, { timeout: 4_000 })
    // tocarlo lo quita antes, con su transición: la app queda lista enseguida
    await page.getByRole('button', { name: 'Más opciones' }).click()
    await page.getByRole('button', { name: 'Salir y terminar turno' }).click()
    await page.keyboard.type('111111')
    await saludo.click()
    await expect(saludo).toHaveCount(0, { timeout: 1_000 })
    await page.getByRole('button', { name: /^Mesa M1,/ }).click() // sigue el uso normal
    await page.reload()
    await expect(page.getByRole('navigation', { name: 'Secciones' })).toBeVisible()
    await expect(saludo).toHaveCount(0)
  })

test('al desbloquear el celular un fallo de red pasajero no muestra "Sin conexión"; una caída real sí', async ({ page }) => {
  await enter(page, '111111')
  const banner = page.getByText('Sin conexión.', { exact: false }).first()
  const pantalla = (hidden: boolean) => page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  let syncs = 0
  await page.route('**/sync**', (r) => { syncs++; return r.continue() })
  await pantalla(true)
  await page.waitForTimeout(4_000)
  expect(syncs).toBe(0) // con la pantalla apagada no se pregunta al servidor
  // al prender, la primera petición falla como cuando el wifi aún se reconecta
  let fallar = 1
  await page.unroute('**/sync**')
  await page.route('**/sync**', (r) => (fallar-- > 0 ? r.abort() : r.continue()))
  await pantalla(false)
  for (let i = 0; i < 10; i++) { await expect(banner).toHaveCount(0); await page.waitForTimeout(400) }
  // sin red de verdad, el aviso sale
  await page.unroute('**/sync**')
  await page.route('**/sync**', (r) => r.abort())
  await expect(banner).toBeVisible({ timeout: 10_000 })
  await page.unroute('**/sync**')
  await expect(banner).toHaveCount(0, { timeout: 10_000 })
})

test('cuando la sesión vence, vuelve al PIN y dice por qué', async ({ page }) => {
  await enter(page, '111111')
  await page.route('**/sync**', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"message":"Sesión vencida"}' }))
  await expect(page.getByText('Tu sesión se cerró: entra de nuevo con tu PIN')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByRole('navigation', { name: 'Secciones' })).toBeHidden()
})

test('el admin crea a una persona y el sistema le genera el PIN', async ({ page }) => {
  await enter(page, '111111')
  await page.getByRole('button', { name: 'Personal' }).click()
  await page.getByRole('button', { name: '+ Nuevo' }).click()
  await page.getByLabel('Nombre').fill('Laura')
  await page.getByRole('button', { name: 'Guardar' }).click()
  const pin = (await page.getByRole('button', { name: /^PIN nuevo \d/ }).textContent())!
  expect(pin).toMatch(/^\d{6}$/)
  await page.getByRole('button', { name: 'Listo' }).click()
  await page.getByRole('button', { name: 'Salir' }).click()
  await page.keyboard.type(pin)
  await expect(page.locator('.welcome')).toContainText('Laura')
})

test('quien perdió el acceso ya no entra sin red con su PIN viejo en la tablet', async ({ browser }) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  const user = (id: string, extra = {}) => api('PUT', `/users/${id}`, { id, name: id, role: 'mesero', newPin: true, ...extra })
  const pedro = (await user('pedro')).pin
  const lucia = (await user('lucia')).pin
  await enter(page, lucia) // las dos entran con red: la tablet guarda sus huellas
  await page.waitForFunction(() => navigator.serviceWorker.controller)
  await page.getByRole('button', { name: 'Salir' }).click()
  await page.keyboard.type(pedro)
  await expect(page.getByRole('navigation', { name: 'Secciones' })).toBeVisible()

  // a Pedro le generan un PIN nuevo con la sesión abierta: la siguiente sincronización lo saca
  await user('pedro')
  await expect(page.getByText('Ya no tienes acceso')).toBeVisible({ timeout: 10_000 })
  // Lucía queda desactivada mientras Mateo trabaja en la tablet: su huella también se borra
  await enter(page, pins.mateo)
  await user('lucia', { active: false, newPin: false })
  await page.waitForTimeout(4_000) // una sincronización (cada 3 s)
  await page.getByRole('button', { name: 'Salir' }).click()

  await context.setOffline(true)
  for (const old of [pedro, lucia]) {
    await page.keyboard.type(old)
    const notKnown = page.getByText('ese PIN aún no ha entrado en este dispositivo')
    await expect(notKnown).toBeVisible()
    await expect(notKnown).toBeHidden() // el aviso de un PIN no debe contar para el siguiente
  }
  await page.keyboard.type(pins.mateo) // quien sigue activo sí entra sin red
  await expect(page.getByRole('navigation', { name: 'Secciones' })).toBeVisible()
  await context.close()
})

test('el admin escribe a mano el PIN de alguien: no cambia hasta confirmarlo y no puede repetirse', async ({ page }) => {
  await api('PUT', '/users/caro', { id: 'caro', name: 'Caro', role: 'mesero', pin: '908070' })
  await enter(page, '111111')
  await page.getByRole('button', { name: 'Personal' }).click()
  await page.getByRole('row', { name: /Caro/ }).getByRole('button', { name: 'Editar' }).click()
  const campo = page.getByLabel('PIN nuevo (6 números)')
  const confirmar = page.getByRole('button', { name: 'Confirmar PIN' })
  await campo.pressSequentially('01a23')
  await expect(campo).toHaveValue('0123') // solo números, y el cero del inicio se queda
  await expect(confirmar).toBeDisabled()
  await campo.fill('111111') // el del dueño
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByText('Confirma el PIN nuevo o borra el campo')).toBeVisible()
  await confirmar.click()
  await expect(page.getByText('Ese PIN ya lo usa otra persona')).toBeVisible()
  // si se cae la red al confirmar, el PIN no queda escrito en la tablet
  await page.route('**/users/caro', (r) => r.abort())
  await campo.fill('012399')
  await confirmar.click()
  await expect(page.getByText('vuelve a confirmar el PIN')).toBeVisible()
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('012399')
  await page.unroute('**/users/caro')
  await page.screenshot({ path: 'test-results/personal-pin.png' })
  await page.reload()
  await page.getByRole('button', { name: 'Personal' }).click()
  await page.getByRole('row', { name: /Caro/ }).getByRole('button', { name: 'Editar' }).click()
  await campo.fill('012399')
  await page.setViewportSize({ width: 360, height: 760 })
  await page.screenshot({ path: 'test-results/personal-pin-360.png' })
  await confirmar.click()
  await expect(page.getByRole('button', { name: 'PIN nuevo 012399' })).toBeVisible()
  const entra = async (pin: string) => (await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }) })).status
  expect([await entra('908070'), await entra('012399')]).toEqual([401, 200])
})

test('un admin se genera un PIN nuevo: lo ve, lo copia y a los 10 s la app sale para que entre con él', async ({ browser }) => {
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await context.newPage()
  const old = (await api('PUT', '/users/ana', { id: 'ana', name: 'Ana', role: 'admin', newPin: true })).pin
  await enter(page, old)
  await page.getByRole('button', { name: 'Personal' }).click()
  await page.getByRole('row', { name: /Ana/ }).getByRole('button', { name: 'Editar' }).click()
  await page.getByRole('button', { name: 'Generar PIN' }).click()
  const pin = await page.getByLabel('PIN nuevo (6 números)').inputValue() // se ve en el campo, sin aplicar todavía
  expect(pin).toMatch(/^\d{6}$/)
  await page.getByRole('button', { name: 'Confirmar PIN' }).click()
  const shown = page.getByRole('button', { name: `PIN nuevo ${pin}` })
  expect(pin).not.toBe(old)
  await expect(page.getByRole('alert')).toContainText('la app se cerrará en')
  await page.waitForTimeout(4_000) // una sincronización no la cierra antes de tiempo
  await page.mouse.click(5, 5) // tocar afuera tampoco: el PIN se perdería
  await expect(shown).toBeVisible()
  await shown.click()
  await expect(page.getByText('PIN copiado')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(pin)

  // a los 10 s sale sola; el PIN viejo ya no entra y el nuevo sí
  await expect(page.getByRole('navigation', { name: 'Secciones' })).toBeHidden({ timeout: 10_000 })
  await page.keyboard.type(old)
  await expect(page.getByRole('navigation', { name: 'Secciones' })).toBeHidden()
  await page.waitForTimeout(3_500) // el aviso del PIN equivocado se va y el teclado queda limpio
  await page.getByRole('button', { name: 'Pegar PIN' }).click() // el que se copió arriba
  await expect(page.getByRole('navigation', { name: 'Secciones' })).toBeVisible()
  await context.close()
})

test('el admin elimina a quien no tiene historial; a quien ya vendió solo se le puede desactivar', async ({ page }) => {
  // una venta de Mateo: con historial no se le puede eliminar
  const mateo = (await (await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: pins.mateo }) })).json()).token
  await fetch(`${API}/accounts`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mateo}` }, body: JSON.stringify({ id: 'hist1', tableId: 'm8' }) })
  await api('POST', '/accounts/hist1/lines', { id: 'hist1l', productId: 'espresso' })
  await api('PUT', '/users/temporal', { id: 'temporal', name: 'Temporal', role: 'mesero', newPin: true })
  await enter(page, '111111')
  await page.getByRole('button', { name: 'Personal' }).click()

  const edit = (name: string) => page.getByRole('row', { name: new RegExp(name) }).getByRole('button', { name: 'Editar' }).click()
  await edit('Temporal')
  await page.getByRole('button', { name: 'Eliminar' }).click()
  await page.getByRole('dialog', { name: '¿Eliminar a Temporal?' }).getByRole('button', { name: 'Eliminar' }).click()
  await expect(page.getByRole('status')).toHaveText('Temporal eliminado')
  await expect(page.getByRole('row', { name: /Temporal/ })).toHaveCount(0)

  await edit('Mateo')
  await page.getByRole('button', { name: 'Eliminar' }).click()
  await page.getByRole('dialog', { name: '¿Eliminar a Mateo?' }).getByRole('button', { name: 'Eliminar' }).click()
  await expect(page.getByText('desactívalo en lugar de eliminarlo')).toBeVisible()
  await expect(page.getByRole('row', { name: /Mateo/ }).getByRole('button', { name: 'Editar' })).toHaveCount(1) // sigue en el personal (también sale en Turnos)
})

test('venta rápida: mostrador, cobrar ya, sin comandas ni factura impresa', async ({ page }) => {
  await enter(page, '111111')
  await page.getByRole('button', { name: 'Venta rápida' }).click()
  await product(page, 'Espresso').click()
  await page.getByRole('button', { name: 'Cobrar ya, sin comanda' }).first().click()
  await page.getByRole('group', { name: 'Método del pago 1' }).getByRole('button', { name: 'Transferencia' }).click()
  await page.getByLabel('Foto del comprobante').setInputFiles('e2e/fixtures/comprobante.jpg')
  await expect(page.getByRole('img', { name: 'Comprobante de la transferencia' })).toBeVisible()
  await confirmPay(page)
  await expect(page.getByRole('status').filter({ hasText: 'cuenta cerrada' })).toBeVisible()
  await expect(page.getByText(/COMANDA|Impresión/)).toHaveCount(0)
  const { data } = await api('GET', '/sync')
  const inv = data.invoices.at(-1)
  expect(inv).toMatchObject({ tableName: 'Mostrador', lines: [{ name: 'Espresso' }], payments: [{ method: 'Transferencia' }] })
  await page.getByRole('button', { name: 'Facturación' }).click()
  await page.getByRole('row').filter({ hasText: inv.number }).getByRole('button', { name: 'Comprobante' }).click()
  await expect(page.getByRole('dialog').getByRole('img', { name: 'Comprobante de la transferencia' })).toBeVisible()
})

test('la sesión sigue al recargar; entrar abre el turno y Salir lo cierra', async ({ page }) => {
  await enter(page, pins.mateo)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Salón' })).toBeVisible() // no volvió a pedir el PIN
  await expect.poll(async () => (await api('GET', '/sync')).data.attendance.filter((a: { userId: string; out?: string }) => a.userId === 'mateo' && !a.out).length).toBe(1)
  await page.getByRole('button', { name: 'Salir' }).click()
  await expect(page.locator('.door')).toBeVisible()
  await expect.poll(async () => (await api('GET', '/sync')).data.attendance.filter((a: { userId: string; out?: string }) => a.userId === 'mateo' && !a.out).length).toBe(0)
})

test('menú del QR: carrusel por categoría con dibujo, nombre y precio, sin entrar', async ({ page }) => {
  await page.goto('/#menu')
  const calientes = page.getByRole('region', { name: 'Bebidas calientes' })
  const espresso = calientes.getByRole('listitem').filter({ hasText: 'Espresso' })
  await expect(espresso.getByRole('img', { name: 'Espresso' })).toBeVisible()
  await expect(espresso).toContainText('$ 5.000')
  await page.getByRole('navigation', { name: 'Categorías' }).getByRole('button', { name: 'Postres' }).click()
  await expect(page.getByRole('region', { name: 'Postres' })).toBeInViewport()
  await expect(page.getByRole('navigation', { name: 'Secciones' })).toHaveCount(0) // el cliente no ve el POS
})

test('factura ya cobrada: se corrige el precio, se sube el comprobante después y se ve el motivo de la anulación', async ({ page }) => {
  await api('POST', '/accounts', { id: 'fix1', tableId: 'm4' })
  await api('POST', '/accounts/fix1/lines', { id: 'fix1l', productId: 'espresso' })
  await api('POST', '/accounts/fix1/send')
  const { number } = await api('POST', '/accounts/fix1/pay', { payments: [{ method: 'Transferencia', amount: 5000 }] })
  await enter(page, '111111')
  await page.getByRole('button', { name: 'Facturación' }).click()
  const row = page.getByRole('row').filter({ hasText: number })

  await row.getByRole('button', { name: 'Corregir precio' }).click()
  const form = page.getByRole('dialog', { name: `Corregir precio · ${number}` })
  await form.getByLabel('1 × Espresso').fill('7000')
  await form.getByLabel('Motivo').fill('precio viejo')
  await form.getByRole('button', { name: 'Guardar corrección' }).click()
  await expect(form).toHaveCount(0)
  await expect(row).toContainText('$ 7.000')
  await expect(row).toContainText('antes $ 5.000: precio viejo')

  await row.getByRole('button', { name: 'Comprobante' }).click()
  const proof = page.getByRole('dialog', { name: 'Comprobante de la transferencia' })
  await proof.locator('input[type=file]').setInputFiles('e2e/fixtures/comprobante.jpg')
  await expect(proof.getByRole('img', { name: 'Comprobante de la transferencia' })).toBeVisible()
  await proof.getByRole('button', { name: 'Cerrar' }).click()
  await page.reload()
  await page.getByRole('button', { name: 'Facturación' }).click()
  await row.getByRole('button', { name: 'Comprobante' }).click()
  await expect(proof.getByRole('img', { name: 'Comprobante de la transferencia' })).toBeVisible() // quedó guardada en la API
  await proof.getByRole('button', { name: 'Cerrar' }).click()

  await row.getByRole('button', { name: 'Anular' }).click()
  await page.getByLabel('Motivo').fill('cliente devolvió')
  await page.getByRole('dialog').getByRole('button', { name: 'Anular' }).click()
  await expect(row).toContainText('cliente devolvió')
  await page.getByRole('button', { name: 'Cuentas' }).click()
  await page.getByRole('button', { name: 'Cerradas' }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  const account = page.getByRole('row').filter({ hasText: 'M4' })
  await expect(account).toContainText('anulada')
  expect((await account.boundingBox())!.height).toBeLessThan(50) // una sola línea, también en el celular
  expect(await page.locator('.oneline').evaluate((t) => t.getBoundingClientRect().right - t.parentElement!.getBoundingClientRect().right)).toBeLessThan(-10) // cabe sin deslizar
  await page.screenshot({ path: 'test-results/cuentas.png' })
  await account.click() // sin botón Ver: la fila abre el detalle
  await expect(page.getByRole('note', { name: 'Anulación' })).toContainText('cliente devolvióPidió: DueñoAutorizó: Dueño')
  await page.waitForTimeout(300)
  await page.screenshot({ path: 'test-results/detalle.png' })

  await page.getByRole('button', { name: 'Eliminar cuenta' }).click()
  await page.getByRole('button', { name: 'Sí, eliminar' }).click()
  await expect(page.getByRole('status')).toHaveText('Cuenta eliminada')
  await expect(page.getByRole('button', { name: 'Cerradas' })).toHaveAttribute('aria-pressed', 'true') // vuelve a la misma pestaña
  await expect(account).toHaveCount(0)
  expect((await api('GET', '/sync')).data.invoices.some((i: { number: string }) => i.number === number)).toBe(false)
})

test('buscar en menú e inventario filtra sin importar tildes', async ({ page }) => {
  await enter(page, '111111')
  await page.getByRole('button', { name: 'Menú y recetas' }).click()
  await page.getByLabel('Buscar en el menú').fill('jamon')
  await expect(page.getByRole('row', { name: /Croissant jamón/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /Brownie/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Inventario' }).click()
  await page.getByLabel('Buscar en el inventario').fill('cafe')
  await expect(page.getByRole('row', { name: /Café/ }).first()).toBeVisible()
  await page.getByLabel('Buscar en el inventario').fill('zzz')
  await expect(page.getByText('Ningún insumo coincide')).toBeVisible()
})

test('sin comandas: enviar no abre nada y la cuenta sigue abierta para pedir más', async ({ page }) => {
  await api('PUT', '/settings', { comandas: false })
  await enter(page, '111111')
  await openTable(page, 'M7')
  await product(page, 'Espresso').click()
  await page.getByRole('button', { name: /^Enviar pedido/ }).click()
  await expect(page.getByRole('status')).toHaveText('Pedido enviado')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await product(page, 'Espresso').click() // sigue en la misma cuenta
  await expect(page.getByRole('button', { name: /^Enviar pedido/ })).toBeVisible()
  await api('PUT', '/settings', { comandas: true })
})

test('en el celular la barra trae lo esencial y el resto sale con los 3 puntos', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await enter(page, '111111')
  const bar = page.getByRole('navigation', { name: 'Secciones' })
  await expect(bar.getByRole('button')).toHaveText(['Salón', /^Cuentas/, 'Caja', 'Ajustes', 'Más'])
  await bar.getByRole('button', { name: 'Más opciones' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Inventario' }).click()
  await expect(page.getByRole('heading', { name: 'Inventario' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await bar.getByRole('button', { name: 'Más opciones' }).click()
  await page.getByRole('button', { name: 'Salir y terminar turno' }).click()
  await expect(page.locator('.door')).toBeVisible()
})

const swiper = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page)
  return async (x1: number, y1: number, x2: number, y2: number) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y: y1 }] })
    for (let i = 1; i <= 5; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x1 + ((x2 - x1) * i) / 5, y: y1 + ((y2 - y1) * i) / 5 }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
}

test('en el celular, deslizar cambia entre cuentas abiertas y cerradas', async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage()
  await enter(page, '111111')
  await page.getByRole('navigation', { name: 'Secciones' }).getByRole('button', { name: 'Cuentas' }).click()
  const swipe = await swiper(page)
  const closed = page.getByRole('button', { name: 'Cerradas' })
  await swipe(300, 600, 100, 610)
  await expect(closed).toHaveAttribute('aria-pressed', 'true')
  await swipe(200, 650, 180, 400) // subir por la lista no cambia de pestaña
  await expect(closed).toHaveAttribute('aria-pressed', 'true')
  await swipe(100, 600, 300, 610) // empieza sobre la tabla: no abre el detalle
  await expect(closed).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('heading', { name: 'Cuentas' })).toBeVisible()
})

test('el detalle de una cuenta cerrada dice cómo se pagó, con cuánto y el cambio', async ({ page }) => {
  await enter(page, '111111')
  await openTable(page, 'M8')
  await product(page, 'Espresso').click()
  await page.getByRole('button', { name: 'Cobrar ya, sin comanda' }).first().click()
  await page.getByRole('group', { name: 'Método del pago 1' }).getByRole('button', { name: 'Efectivo' }).click()
  await page.getByLabel('Efectivo recibido').fill('20000')
  await confirmPay(page)
  await expect(page.getByRole('status').filter({ hasText: 'cuenta cerrada' })).toBeVisible()
  await page.getByRole('navigation', { name: 'Secciones' }).getByRole('button', { name: 'Cuentas' }).click()
  await page.getByRole('button', { name: 'Cerradas' }).click()
  await page.getByRole('button', { name: 'Excel' }).click()
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Descargar Excel' }).click()])
  expect(file.suggestedFilename()).toMatch(/^cuentas_.*\.xlsx$/)
  await file.saveAs('test-results/cuentas.xlsx')
  await page.getByRole('row').filter({ hasText: 'M8' }).click()
  const pago = page.getByRole('group', { name: 'Pago', exact: true })
  await expect(pago).toContainText('Pagó en Efectivo$ 5.000')
  await expect(pago).toContainText('Recibido $ 20.000Cambio $ 15.000')
})

test('el detalle de una cuenta pagada por transferencia deja subir el comprobante', async ({ page }) => {
  await api('POST', '/accounts', { id: 'tr1', tableId: 'b1' })
  await api('POST', '/accounts/tr1/lines', { id: 'tr1l', productId: 'espresso' })
  await api('POST', '/accounts/tr1/send')
  await api('POST', '/accounts/tr1/pay', { payments: [{ method: 'Transferencia', amount: 5000 }] })
  const abrir = async () => {
    await page.getByRole('navigation', { name: 'Secciones' }).getByRole('button', { name: 'Cuentas' }).click()
    await page.getByRole('button', { name: 'Cerradas' }).click()
    await page.getByRole('row').filter({ hasText: 'B1' }).click()
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await enter(page, '111111')
  await abrir()
  await expect(page.getByRole('button', { name: 'Subir comprobante' })).toBeVisible()
  await page.waitForTimeout(300)
  await page.screenshot({ path: 'test-results/subir.png' })
  await page.locator('input[type=file]').setInputFiles('e2e/fixtures/comprobante.jpg')
  const foto = page.getByRole('img', { name: 'Comprobante de la transferencia' })
  await expect(foto).toBeVisible()
  await page.reload()
  await abrir()
  await expect(foto).toBeVisible() // quedó guardada en la API
})

test('en computador el menú se minimiza a íconos, la sección gana el ancho y se recuerda al recargar', async ({ page }) => {
  await enter(page, '111111')
  const ancho = async () => (await page.locator('main').boundingBox())!.width
  const antes = await ancho()
  await page.getByRole('button', { name: 'Minimizar menú' }).click()
  expect(await ancho()).toBeGreaterThan(antes + 150)
  await page.getByRole('button', { name: 'Inventario' }).click() // el ícono conserva su nombre
  await expect(page.getByRole('heading', { name: 'Inventario' })).toBeVisible()
  await page.waitForTimeout(300)
  await page.screenshot({ path: 'test-results/mini.png' })
  await page.reload()
  await page.getByRole('button', { name: 'Expandir menú' }).click()
  expect(await ancho()).toBe(antes)
})

test('Reportes: Exportar descarga una imagen de la sección', async ({ page }) => {
  await enter(page, '111111')
  await page.getByRole('button', { name: 'Reportes' }).click()
  const exportar = async (ruta: string) => {
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exportar' }).click()])
    expect(file.suggestedFilename()).toMatch(/^reportes_.*\.png$/)
    await file.saveAs(ruta)
  }
  await exportar('test-results/reportes.png')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await exportar('test-results/reportes-celular.png')
})

test('el comprobante también puede ser un PDF, al cobrar y al abrir la cuenta después', async ({ page }) => {
  await enter(page, '111111')
  await openTable(page, 'B2')
  await product(page, 'Espresso').click()
  await page.getByRole('button', { name: 'Cobrar ya, sin comanda' }).first().click()
  await page.getByRole('group', { name: 'Método del pago 1' }).getByRole('button', { name: 'Transferencia' }).click()
  const archivo = page.getByLabel('Archivo del comprobante')
  await archivo.setInputFiles({ name: 'grande.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(1_100_000, '%PDF-') })
  await expect(page.getByRole('status')).toContainText('más de 1 MB')
  await archivo.setInputFiles('e2e/fixtures/comprobante.pdf')
  await expect(page.getByText('PDF adjunto')).toBeVisible()
  await page.screenshot({ path: 'test-results/cobrar.png' })
  await confirmPay(page)
  await expect(page.getByRole('status').filter({ hasText: 'cuenta cerrada' })).toBeVisible()
  await page.getByRole('navigation', { name: 'Secciones' }).getByRole('button', { name: 'Cuentas' }).click()
  await page.getByRole('button', { name: 'Cerradas' }).click()
  await page.getByRole('row').filter({ hasText: 'B2' }).click()
  const link = page.getByRole('link', { name: 'Abrir comprobante (PDF)' })
  await expect(link).toBeVisible()
  expect(await link.evaluate(async (a: HTMLAnchorElement) => (await (await fetch(a.href)).text()).slice(0, 5))).toBe('%PDF-')
})

test('Cuentas cerradas: ícono por tipo de pago y filtro', async ({ page }) => {
  const venta = async (id: string, tableId: string, payments: object[]) => {
    await api('POST', '/accounts', { id, tableId })
    await api('POST', `/accounts/${id}/lines`, { id: `${id}l`, productId: 'espresso' })
    await api('POST', `/accounts/${id}/send`)
    await api('POST', `/accounts/${id}/pay`, { payments })
  }
  await venta('f1', 'b3', [{ method: 'Efectivo', amount: 5000 }])
  await venta('f2', 'b4', [{ method: 'Efectivo', amount: 2000 }, { method: 'Transferencia', amount: 3000 }])
  await page.setViewportSize({ width: 390, height: 844 })
  await enter(page, '111111')
  await page.getByRole('navigation', { name: 'Secciones' }).getByRole('button', { name: 'Cuentas' }).click()
  await page.getByRole('button', { name: 'Cerradas' }).click()
  const fila = (mesa: string) => page.getByRole('row').filter({ hasText: mesa })
  await expect(fila('B3').getByRole('img', { name: 'Efectivo' })).toBeVisible()
  await expect(fila('B3').getByRole('img', { name: 'Transferencia' })).toHaveCount(0)
  await expect(fila('B4').getByRole('img')).toHaveCount(2) // pagada de las dos formas
  expect(await page.locator('.oneline').evaluate((t) => t.getBoundingClientRect().right - t.parentElement!.getBoundingClientRect().right)).toBeLessThan(-10) // sigue cabiendo
  await page.screenshot({ path: 'test-results/pagos.png', fullPage: true })
  await page.setViewportSize({ width: 360, height: 740 }) // celular pequeño
  expect(await page.locator('.oneline').evaluate((t) => t.getBoundingClientRect().right - t.parentElement!.getBoundingClientRect().right)).toBeLessThan(-10)

  const filtro = page.getByLabel('Tipo de pago')
  const { data } = await api('GET', '/sync')
  const esperado = data.invoices.filter((i: { voided: boolean }) => !i.voided).flatMap((i: { payments: { method: string; amount: number }[] }) => i.payments)
    .filter((p: { method: string }) => p.method === 'Transferencia').reduce((x: number, p: { amount: number }) => x + p.amount, 0)
  await filtro.selectOption('Transferencia')
  await expect(fila('B3')).toHaveCount(0)
  await expect(fila('B4')).toBeVisible()
  await expect(page.locator('.card', { hasText: 'Cobrado en Transferencia' })).toContainText(`$ ${esperado.toLocaleString('es-CO')}`)
  await fila('B4').click()
  await page.getByRole('button', { name: '← Cuentas' }).click()
  await expect(filtro).toHaveValue('Transferencia') // se conserva al volver
  await filtro.selectOption('')
  await expect(fila('B3')).toBeVisible()
})

test('Reportes por día, semana y mes, con el producto ganador', async ({ page }) => {
  // un producto de nombre largo no debe ensanchar la sección en el celular
  await api('PUT', '/products/largo', { id: 'largo', name: 'Helado combinado (vainilla + cookies & cream) con topping de chocolate', category: 'Postres', price: 7000, station: 'barra', available: true, recipe: [] })
  await api('POST', '/accounts', { id: 'rep-largo', tableId: 'b3' })
  await api('POST', '/accounts/rep-largo/lines', { id: 'rep-largo-1', productId: 'largo' })
  await api('POST', '/accounts/rep-largo/send')
  await api('POST', '/accounts/rep-largo/pay', { payments: [{ method: 'Efectivo', amount: 7000 }] })
  await enter(page, '111111')
  await page.getByRole('button', { name: 'Reportes' }).click()
  await expect(page.getByRole('heading', { level: 2 })).toContainText('Semana del')
  await expect(page.getByText(/Ganador: /)).toBeVisible()
  const elegido = await page.getByLabel('Producto a revisar').inputValue()
  expect(elegido).not.toBe('') // por defecto el ganador
  await expect(page.locator('.kpis .card', { hasText: 'Puesto' })).toContainText('#1 de')
  await expect(page.getByRole('region', { name: 'Menú' }).locator('.pill', { hasText: /Estrella|Caballo|Enigma|Perro/ }).first()).toBeVisible()
  await expect(page.getByText('Claves para decidir')).toBeVisible()
  await page.screenshot({ path: 'test-results/reportes-semana.png', fullPage: true })
  const escala = page.getByRole('group', { name: 'Escala' })
  await escala.getByRole('button', { name: 'Mes' }).click()
  await expect(page.getByRole('heading', { level: 2 })).toContainText(String(new Date().getFullYear()))
  await escala.getByRole('button', { name: 'Día' }).click()
  await expect(page.getByText('Ventas por hora')).toBeVisible()
  await page.getByRole('button', { name: 'Periodo anterior' }).click()
  await expect(page.getByRole('button', { name: 'Ir a hoy' })).toBeVisible()
  await page.getByRole('button', { name: 'Ir a hoy' }).click()
  await expect(page.locator('.pill', { hasText: 'en curso' })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await escala.getByRole('button', { name: 'Semana' }).click()
  const tabs = page.getByRole('navigation', { name: 'Secciones del reporte' })
  await expect(page.getByRole('region', { name: 'Horarios' })).toBeHidden() // en el celular, una sección a la vez
  await page.screenshot({ path: 'test-results/reportes-celular-resumen.png', fullPage: true })
  // el contenido de la sección no pasa del borde derecho (las tablas largas se deslizan dentro de su tarjeta)
  const overflow = () => page.evaluate(() => Math.max(...[...document.querySelectorAll('.reportes > *, .rep-sec.on > *, .rep-sec.on .card, .rep-sec.on select')]
    .map((e) => e.getBoundingClientRect().right)) - window.innerWidth)
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 800 })
    for (const sec of ['Resumen', 'Tendencia', 'Productos', 'Menú', 'Horarios', 'Operación']) {
      await tabs.getByRole('button', { name: sec }).click()
      expect(await overflow(), `${sec} a ${width}px`).toBeLessThanOrEqual(0)
    }
  }
  await tabs.getByRole('button', { name: 'Productos' }).click()
  await page.getByLabel('Producto a revisar').selectOption('largo')
  expect(await overflow()).toBeLessThanOrEqual(0)
  await page.screenshot({ path: 'test-results/reportes-celular-320-productos.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  for (const sec of ['Tendencia', 'Productos', 'Menú', 'Horarios']) {
    await tabs.getByRole('button', { name: sec }).click()
    await expect(page.getByRole('region', { name: sec })).toBeVisible()
    await page.screenshot({ path: `test-results/reportes-celular-${sec}.png`, fullPage: true })
  }
})

test('cobrar pide confirmar el tipo de pago, y volver no cierra la cuenta', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await enter(page, '111111')
  await openTable(page, 'B4')
  await product(page, 'Espresso').click()
  await page.getByRole('button', { name: 'Cobrar ya, sin comanda' }).first().click()
  const metodo = page.getByRole('group', { name: 'Método del pago 1' })
  await expect(metodo.locator('[aria-pressed=true]')).toHaveCount(0) // nada marcado: hay que elegir
  await expect(page.getByRole('button', { name: 'Elige cómo paga' })).toBeDisabled()
  // solo lo común a la vista: dividir queda adentro y el botón de cobrar se ve sin desplazarse
  await expect(page.getByRole('button', { name: '2 partes' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Elige cómo paga' })).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: 'test-results/pago-sin-elegir.png' })
  await metodo.getByRole('button', { name: 'Efectivo' }).click()
  await page.getByLabel('Efectivo recibido').fill('3000')
  await expect(page.getByRole('button', { name: /^Cobrar \$/ })).toBeDisabled() // recibió menos de lo que debe
  await page.getByLabel('Efectivo recibido').fill('20000')
  await page.screenshot({ path: 'test-results/pago-metodos.png' })
  await page.getByRole('button', { name: /^Cobrar \$/ }).click()
  const aviso = page.getByRole('dialog', { name: '¿Cerrar esta cuenta?' })
  await expect(aviso).toContainText('Revisa el tipo de pago')
  await expect(aviso.locator('.pay-check')).toContainText('Efectivo')
  await expect(aviso).toContainText('Cambio $ 15.000')
  // un doble toque en Cobrar no aprueba el aviso sin leerlo
  await aviso.getByRole('button', { name: /^Sí, confirmar/ }).click({ force: true })
  await expect(aviso).toBeVisible()
  await page.screenshot({ path: 'test-results/pago-confirmar.png' })
  await aviso.getByRole('button', { name: 'Volver y corregir' }).click()
  await metodo.getByRole('button', { name: 'Transferencia' }).click()
  await page.getByRole('button', { name: /^Cobrar \$/ }).click()
  await expect(aviso.locator('.pay-check')).toContainText('Transferencia')
  await expect(aviso).toContainText('Sin comprobante adjunto')
  await aviso.getByRole('button', { name: /Sí, confirmar pago/ }).click()
  await expect(page.getByRole('status').filter({ hasText: 'cuenta cerrada' })).toBeVisible()
  const { data } = await api('GET', '/sync')
  expect(data.invoices.at(-1).payments).toEqual([{ method: 'Transferencia', amount: 5000 }])
})

test('en el celular, deslizar recorre las secciones de Reportes', async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage()
  await enter(page, '111111')
  await page.getByRole('button', { name: 'Más opciones' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Reportes' }).click()
  const swipe = await swiper(page)
  const tabs = page.getByRole('navigation', { name: 'Secciones del reporte' })
  await swipe(100, 600, 300, 610) // en la primera no hay anterior
  for (const sec of ['Resumen', 'Tendencia', 'Productos', 'Menú', 'Horarios', 'Operación']) {
    await expect(page.getByRole('region', { name: sec })).toBeVisible()
    await expect(tabs.getByRole('button', { name: sec })).toBeInViewport({ ratio: 1 }) // la pestaña acompaña
    await swipe(300, 740, 100, 745)
  }
  await expect(page.getByRole('region', { name: 'Operación' })).toBeVisible() // en la última se queda
  await swipe(100, 740, 300, 745)
  await expect(page.getByRole('region', { name: 'Horarios' })).toBeVisible()
  await swipe(200, 740, 180, 450) // bajar no cambia de sección
  await expect(page.getByRole('region', { name: 'Horarios' })).toBeVisible()
})

test('Facturación cabe sin deslizar de lado, con las acciones en íconos', async ({ page }) => {
  await api('POST', '/accounts', { id: 'fe1', tableId: 'm4' })
  await api('POST', '/accounts/fe1/lines', { id: 'fe1l', productId: 'espresso' })
  await api('POST', '/accounts/fe1/send')
  await api('POST', '/accounts/fe1/pay', { payments: [{ method: 'Transferencia', amount: 5000 }], customer: { docType: 'NIT', doc: '900123456-7', name: 'Distribuidora de Alimentos del Caribe S.A.S.', email: 'facturacion.electronica@distribuidoracaribe.com' } })
  await enter(page, '111111')
  await page.getByRole('button', { name: 'Facturación' }).click()
  await expect(page.getByRole('row').filter({ hasText: 'Distribuidora' }).locator('.actions button')).toHaveCount(5)
  // se encuentra por lo que uno recuerda de la venta, no solo por el número
  const buscar = page.getByLabel('Buscar factura')
  const filas = page.locator('.invoices tbody tr')
  await buscar.fill('distribuidora m4 5000 espresso')
  await expect(filas).toHaveCount(1)
  await buscar.fill('distribuidora capuccino')
  await expect(filas).toHaveCount(0)
  await buscar.fill('distribuidora')
  await page.getByLabel('Día').fill('2020-01-01')
  await expect(filas).toHaveCount(0)
  await page.getByRole('button', { name: 'Todos los días' }).click()
  await expect(filas).toHaveCount(1)
  await buscar.fill('')
  for (const width of [1280, 1101, 1024, 820, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.locator('.card.scroll').evaluate((e) => e.scrollWidth - e.clientWidth), `a ${width}px`).toBeLessThanOrEqual(0)
    if (width === 1280 || width === 360) await page.screenshot({ path: `test-results/facturacion-${width}.png` })
  }
})

// al final: cierra la caja que usan las demás pruebas y la deja reabierta
test('una caja por día: cerrada no se abre otra, un admin la reabre', async ({ page }) => {
  const { data } = await api('GET', '/sync')
  for (const a of data.accounts.filter((x: { status: string; lines: unknown[] }) => x.status === 'open' && x.lines.length)) await api('POST', `/accounts/${a.id}/void`, { reason: 'limpieza de la prueba' })
  await api('POST', '/cash/close', { countedCash: 0 })
  expect((await api('POST', '/cash/open', { base: 1000 })).message).toContain('mismo día')
  await enter(page, '111111')
  await page.getByRole('navigation', { name: 'Secciones' }).getByRole('button', { name: 'Caja' }).click()
  await expect(page.getByRole('alert')).toContainText('No se puede abrir otra caja hoy')
  await page.screenshot({ path: 'test-results/caja-cerrada.png' })
  // un cierre se abre con sus cuentas, cada cuenta con su detalle, y de ahí se vuelve al cierre
  const ventas = (await api('GET', '/sync')).data.invoices.length
  await page.getByRole('row').nth(1).click()
  await expect(page.getByRole('heading', { name: /^Cierre del/ })).toBeVisible()
  expect(await page.locator('tbody tr').count()).toBeGreaterThanOrEqual(ventas)
  await page.screenshot({ path: 'test-results/cierre.png', fullPage: true })
  await page.setViewportSize({ width: 360, height: 740 })
  expect(await page.locator('.oneline').evaluate((t) => t.getBoundingClientRect().right - t.parentElement!.getBoundingClientRect().right)).toBeLessThan(0)
  await page.screenshot({ path: 'test-results/cierre-celular.png' })
  await page.getByRole('row').filter({ has: page.getByRole('img', { name: 'Transferencia' }) }).first().click()
  await expect(page.getByText('Pagó en')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Eliminar cuenta' })).toHaveCount(0) // la caja ya se cerró
  // el precio se corrige ahí mismo, sin buscar la factura; el número queda a la vista
  const numero = await page.locator('.timeline b').innerText()
  await page.getByRole('button', { name: 'Corregir precio' }).click()
  const form = page.getByRole('dialog', { name: `Corregir precio · ${numero}` })
  await expect(form).toContainText('La caja de esta venta ya se cerró')
  await form.locator('input[type=number]').first().fill('4321')
  await form.getByLabel('Motivo').fill('precio mal puesto')
  await form.getByRole('button', { name: 'Guardar corrección' }).click()
  await expect(page.locator('.kpi.total')).toHaveText('$ 4.321')
  await expect(page.getByText('precio mal puesto')).toBeVisible()
  await page.screenshot({ path: 'test-results/cuenta-corregida.png', fullPage: true })
  await page.getByRole('button', { name: '← Cierre de caja' }).click()
  await expect(page.getByRole('heading', { name: /^Cierre del/ })).toBeVisible()
  await page.getByRole('button', { name: '← Caja' }).click()
  await page.getByRole('button', { name: 'Reabrir la caja de hoy' }).click()
  await expect(page.getByRole('status')).toHaveText('Caja de hoy reabierta')
  await expect(page.getByRole('heading', { name: 'Caja', level: 1 })).toBeVisible()
})
