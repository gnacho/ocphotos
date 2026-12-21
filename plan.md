# Plan: app de fotos tipo Immich/Memories para OpenCloud

## Estado a 21 de diciembre de 2026

- El análisis de viabilidad está entregado en `analisis-fotos-opencloud.md`, con el estado real del proyecto en §13.
- El producto vivo es la extensión nativa `ocphotos` (v1.8.1), desplegada en `drive.domatix.cloud` y servida por la API del módulo de fotos de `ocapps`, que es el proceso que corre en producción (contenedor 4125).
- Los metadatos ya no viven solo en la base de datos: las etiquetas y los favoritos se escriben como sidecars XMP junto a cada foto y el escáner vuelve a leer los que deje cualquier otra herramienta, de modo que la biblioteca sobrevive a reindexar o a mover ficheros.
- El índice recorre todos los espacios que ve cada usuario (personal, espacios de proyecto y compartidos), no solo el personal: cada foto guarda su espacio y la timeline y Carpetas ofrecen selector cuando hay más de uno.
- La 1.7.0 cierra la auditoría de código de diciembre: trece defectos reales corregidos (el carrusel de recuerdos, las teclas del visor, los espacios en Carpetas, los saltos de hora local, las miniaturas que no liberaban sus blobs, los errores que se tragaban el visor y el selector, y el acceso por teclado con sus estados vacíos y sus traducciones). Las galerías de lugar y la pertenencia a álbumes ya las resuelve el servidor en SQL, en vez de recorrer la biblioteca entera en el navegador.
- La 1.8.0 pone la carpeta de la biblioteca en manos del usuario: Ajustes tiene un campo para decir qué carpeta se indexa, el servidor valida que exista antes de aceptarla y lo que queda fuera de la raíz nueva desaparece de la biblioteca sin tocar los ficheros. Nace de encontrar 11.471 fotos indexadas de carpetas que no eran de fotos, porque la raíz era el espacio entero y nadie podía cambiarla sin entrar al contenedor.
- La 1.8.1 hace que una fecha signifique lo mismo desde cualquier dispositivo: el timeline agrupa cada foto por el día que vio su fotógrafo, usando el offset que grabó la cámara y que el servidor ya entrega en `takenOffset`, en vez de recalcularlo en la zona de quien mira. Antes, una foto de las 00:30 en Tokio aparecía bajo el día anterior para alguien que la mirase desde Madrid, y la cabecera del día podía contradecir la fecha del panel de detalles de esa misma foto. Sin offset en el EXIF se sigue el navegador, que es lo único que hay para esas fotos.
- Hay red de seguridad: 353 tests en la extensión y 30 en la PWA, umbrales de cobertura e integración continua en cada pull request, con el estilo de código verificado en el propio CI. Las releases salen de un tag y producen el zip instalable.

## Siguientes frentes

1. **Personas (reconocimiento facial)**. Es el único frente grande que queda. Necesita microservicio de ML aparte, tablas de caras en el servicio, endpoints de personas y la integración en la interfaz, que hoy usa datos demo.
2. **Cobertura de las vistas**. Las pantallas menos cubiertas están entre el 42 % y el 60 %. Subirlas permite después elevar los umbrales de CI sin que el margen se vuelva frágil.
3. **Nada pendiente aquí del servicio.** La copia de `app/server-go`, su Dockerfile y la imagen todo en uno se retiraron el 28 de octubre, así que el backend se desarrolla solo en `ocapps`. Este repo se queda con la extensión y la PWA.
