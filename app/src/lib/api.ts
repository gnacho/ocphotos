/**
 * Una respuesta correcta que no es JSON significa que la petición no llegó a
 * la API: sin la `location` del proxy, la ruta cae en la interfaz web, que
 * contesta 200 con su `index.html`. Antes se intentaba interpretar ese HTML y
 * el usuario leía "Unexpected token '<'", que no nombra ni la ruta ni el
 * proxy. Ver deploy/README.md.
 */
export function assertJson(res: Response, path: string): void {
  const type = res.headers.get('content-type') ?? ''
  if (type.includes('json')) return
  throw new Error(
    `${path} no respondió JSON sino ${type || 'una respuesta sin tipo'}: ` +
      'la ruta de la API no está redirigida al servicio. Falta el bloque del proxy (ver deploy/README.md).',
  )
}
