---
title: "v3.1.0 - Búsqueda por gramática, My Vocabulary, frases i+1 y Card Health"
description: "Busca por gramática y combina patrones, dile a Nadeshiko qué palabras sabes, encuentra frases con una sola palabra nueva y arregla las tarjetas de Anki que sigues fallando."
date: 2026-12-16T00:00:00Z
---

# Nadeshiko v3.1.0 - Búsqueda por gramática, My Vocabulary, frases i+1 y Card Health

Ya está aquí una actualización nueva. Esta trae nuevas formas de encontrar justo lo que buscas, y es el primer paso hacia un Nadeshiko que se adapta a cómo aprendes.

Esta entrada va un poco más allá del correo del anuncio: cómo funciona cada función, algunos consejos y la lista completa de los cambios más chicos.

---

## 🧩 Buscar por gramática

A veces lo que buscas no es una palabra, sino una estructura: cómo se usa de verdad 〜ながら, o cuándo la gente elige 〜たら en vez de 〜ば.

Con la **búsqueda por gramática** puedes consultar unos 500 puntos, de N5 a N1. Escribe `grammar:` en la barra de búsqueda y se abre una lista. Acótala con el patrón (`ながら`), lo que significa (`while`) o un nivel (`N5`), y elige uno. Si ya sabes el nombre, escríbelo directo: `grammar:nagara` y `grammar:ながら` funcionan igual.

También puedes combinarlos. Esto es lo que encuentra cada ejemplo:

- **Dos patrones a la vez:** `grammar:nagara grammar:tai` encuentra frases que tienen los dos, como 富士山を見ながら鰻が食べたくなった ("Me dio un antojo de comer anguila mientras veía el monte Fuji").
- **Un patrón ligado a una palabra:** `grammar:te-shimau@忘れる` te da 忘れちゃったの? ("¿Se te olvidó?") y las demás formas de decir "se me olvidó".
- **Dejar uno fuera:** `grammar:tara -grammar:ba` muestra condicionales con たら y sin ば mezclado, como 終わったら デートの続きしてあげるから 待ってなさい。 ("Cuando termine seguimos con la cita, así que espérame aquí.")
- **Mezclarlo con palabras y filtros:** `行く grammar:tai len:<15` te da líneas cortas como 行きたいか ("¿Quieres ir?").

Algunos detalles:

- **Combinar y excluir:** cada `grammar:` que agregues tiene que estar en la frase, y un `-` adelante deja un punto fuera. Puedes usar hasta 5 de cada uno.
- **Ligar un punto a una palabra:** agrega `@` y la palabra en su forma de diccionario. Nadeshiko busca entonces la gramática en esa palabra, no en cualquier parte de la frase.
- **Editar sobre la marcha:** cada filtro se vuelve un chip, y Retroceso lo vuelve a convertir en texto.

La gramática es más difícil de detectar que las palabras, y antes de esta versión corregimos muchas coincidencias malas. Todavía se le puede escapar alguna, así que si ves una, avísanos.

[Prueba grammar:nagara grammar:tai →](/es/search?grammar=nagara,tai)

![Filtros de gramática como pastillas: 〜ながら, 〜たい, 忘れる combinado con 〜てしまう, 〜たら, 〜ば excluido, 行く combinado con 〜たい, y frases de al menos 16 caracteres](/images/blog/v3-1-0-grammar.webp)

---

## 📚 My Vocabulary

Hasta ahora, Nadeshiko no sabía nada de ti. **My Vocabulary** cambia eso: es un lugar para llevar las palabras que sabes, las que estás aprendiendo y las que prefieres ignorar.

Hay varias formas de llenarlo:

- **Anki:** elige un mazo y un tipo de nota, y Nadeshiko lee tus tarjetas por AnkiConnect. Las tarjetas con un intervalo de 21 días o más cuentan como sabidas, el resto como en aprendizaje, y las que no has repasado se quedan como nuevas. Puedes cambiar el intervalo y dejar fuera las nuevas o las suspendidas. Una vez configurado, Nadeshiko actualiza tus palabras desde Anki por su cuenta, como máximo una vez al día, siempre que Anki esté abierto.
- **JPDB, WaniKani o Jiten:** usa tu API key de JPDB o tu reviews.json, un token de solo lectura de WaniKani (tú eliges qué etapa del SRS cuenta como sabida) o una exportación JSON de Jiten. Las claves nunca se guardan en Nadeshiko.
- **Una lista simple:** una palabra por línea, o una exportación .txt, TSV o CSV de Anki, donde la primera columna se lee como la palabra.
- **Elige tu nivel:** ¿no tienes lista? Elige más o menos cuánto japonés sabes, de N5 a avanzado.
- **Word Sets:** agrega grupos como niveles del JLPT, expresiones comunes o préstamos en katakana, para que también cuenten palabras que nunca estudiaste de forma formal.
- **Mientras buscas:** marca cualquier palabra como sabida, en aprendizaje o ignorada desde la ventana del diccionario.

**Un consejo para las importaciones de Anki:** el ajuste que más importa es el **campo de la palabra**. Muchos tipos de nota para minar ponen la frase primero, y si Nadeshiko lee frases en vez de palabras, casi nada coincide. Ahora Nadeshiko elige el campo que parece de palabras, y si coincide menos del 20% de tus tarjetas, te avisa junto al campo de la palabra en vez de decir que todo salió bien. Si ves ese aviso, elige el campo que tiene solo la palabra e importa de nuevo.

Las tarjetas que no se pueden emparejar van a una lista de **Por revisar**, con el motivo de cada una. Puedes elegir la entrada correcta del diccionario, o descartar las que no son palabras en un clic.

Aquí hay algunas cosas más:

- **Formas relacionadas:** si sabes 約束, お約束 también puede contar como sabida. Tú eliges qué tipos cuentan, como 〜さ o 〜そう.
- **Palabras comunes:** si faltan palabras muy comunes (a menudo las que aprendiste antes de Anki), puedes marcarlas como sabidas en un clic.
- **Exportar:** descarga tus palabras como una copia de respaldo en JSON, o como una lista .txt.

No tiene que quedar perfecto desde el principio. Cuanto más sepa Nadeshiko de ti, mejor funciona todo lo de abajo.

[Configura My Vocabulary →](/es/tools/vocabulary)

---

## 🌱 Frases con una sola palabra nueva (i+1)

Las frases de las que más aprendes son aquellas en las que entiendes todo menos una palabra. Quienes estudian lo llaman i+1, y ahora que Nadeshiko conoce tu vocabulario, puede encontrarlas por ti.

Abre los filtros de búsqueda y elige el reto:

- **i+0:** sabes todas las palabras. Sirve para repasar y leer más rápido.
- **i+1:** exactamente una palabra nueva, resaltada para que la veas de inmediato.
- **i+2 e i+3:** dos o tres palabras nuevas, para cuando te sientes con ánimo.

Las palabras que sabes, sus formas relacionadas y las que ignoraste (útil para los nombres) no cuentan como nuevas. Los niveles que no tienen frases para tu búsqueda aparecen en gris. Y i+1 funciona junto con la búsqueda por gramática, así que `grammar:tai` con i+1 muestra frases con 〜たい en las que solo una palabra es nueva para ti.

Tu vocabulario también empieza a aparecer en el resto del sitio. Sigue en beta, así que espera que cambie:

- **Cobertura en cada título:** cada título de la [página de catálogo](/es/media) muestra cuánto de su vocabulario sabes, cómo se reparten sus frases en i+0, i+1, i+2 y 3+, y una dificultad de Principiante a Experto. Ordena por tu cobertura, o muestra solo los títulos de tu lista de AniList o MyAnimeList.
- **Episodio por episodio:** los mismos números para cada episodio, más un atajo a sus frases i+1, ordenadas por cobertura si quieres. Con tu lista de anime conectada, la página del título también muestra tu siguiente episodio.

![Búsqueda de 今日 con las pestañas All, i+0, i+1, i+2 e i+3, y la palabra nueva resaltada en cada frase](/images/blog/v3-1-0-i1.webp)

---

## 🩺 Card Health

Cualquiera que use Anki conoce la sensación: una tarjeta que fallas una y otra vez hasta que Anki la marca como **leech**. Muchas veces el problema no es la palabra, sino la frase con la que la aprendiste.

Card Health encuentra tus leeches, las tarjetas que están a punto de volverse una y las que fallaste hace poco, con las más urgentes primero. Puedes filtrar por tarjetas que tocan esta semana, leeches o fallos frecuentes (al menos la mitad del umbral de leech de tu Anki).

En cada tarjeta puedes:

- **Elegir una frase nueva:** escoge entre los clips que sugiere Nadeshiko, o busca más.
- **Elegir qué reemplazar:** la frase, la traducción, el audio, la imagen, la fuente o el audio de la palabra. También puedes quitar la etiqueta de leech o reactivar la tarjeta.
- **Deshacer cuando quieras:** deshaz un rescate durante 7 días, o restaura la tarjeta que minaste al principio.

Deshacer devuelve lo que la tarjeta tenía justo antes de ese rescate. Restaurar original devuelve la tarjeta que minaste la primera vez, sin límite de tiempo, porque Nadeshiko guarda una copia de lo que reemplazó el primer rescate. Puedes borrar esas copias, o tu historial de rescates, en los ajustes de Card Health.

Después, sigue cómo le va a la tarjeta en tus repasos: cuántos acertaste antes y después del rescate, y si va mejorando o ya se recuperó. Después de cinco rescates que se puedan evaluar, también recibes un resumen. Una tarjeta rescatada sale de la lista hasta que la vuelves a fallar.

Una pestaña aparte, **Limpieza**, agarra otros problemas:

- palabras, frases, audio de la frase, audio de la palabra o imágenes que faltan,
- archivos de medios que Anki no encuentra,
- posibles duplicados (otra nota con la misma palabra y lectura),
- frases en las que puede que la palabra no aparezca,
- frases con palabras que todavía no sabes, según My Vocabulary.

**Qué necesitas:** Anki en la computadora, con el complemento AnkiConnect (código 2055492159). Si Anki no está conectado, Card Health muestra los pasos. Safari bloquea la conexión con AnkiConnect, así que usa Firefox, Chrome o Brave. La primera revisión corre en tu computadora y no cambia tus tarjetas. Los últimos resultados se guardan en tu cuenta, así que puedes verlos desde cualquier lugar, pero los cambios necesitan Anki abierto.

Card Health sigue en beta, así que espera que algunas revisiones mejoren con el tiempo.

[Abrir Card Health →](/es/tools/card-health)

![Card Health con la lista de leeches y tarjetas con fallos frecuentes, las más urgentes primero, cada una con la acción Rescatar](/images/blog/v3-1-0-card-health.webp)

---

## ✨ Y bastante más

También hubo un montón de cambios más chicos. Aquí van, agrupados para que se lean rápido:

**Búsqueda**

- **Filtros mientras escribes:** escribe `exact:`, `contains:`, `exclude:`, `grammar:` o `len:` directo en la barra. Se vuelven chips, y al copiar la barra te llevas toda la búsqueda como texto. `len:` acepta `<15`, `5-20` o `>40`, o elige corto, medio o largo en el menú.
- **Acción rápida:** elige qué hace el botón Añadir de cada frase (abrir el menú, agregar a tu última tarjeta de Anki, elegir una tarjeta de Anki o guardar en tu última colección), para que lo que más usas esté a un clic.
- **Modo escucha:** las acciones de cada segmento y sus ventanas ahora están disponibles mientras escuchas.
- **Búsquedas vacías:** si no sale nada, Nadeshiko sugiere otras escrituras, otros títulos o el anime que escribiste. Una búsqueda dentro de un título o un episodio que no encuentra nada ofrece buscar en todo lo demás.
- **Furigana de Anki:** pega una palabra como 冴[さ]える y el furigana se quita solo.
- **Exacta y contiene:** las búsquedas exactas también coinciden con frases enteras en las traducciones, y `contains:` ahora incluye también la frase exacta.
- **Solo anime que he visto:** este filtro y la protección contra spoilers ahora se quedan activos al pasar de una búsqueda a la siguiente.

**Diccionario**

- **Una caja de diccionario nueva:** tus diccionarios se apilan como en Yomitan, cada uno bajo su nombre, y los kanji de la palabra quedan junto a las definiciones, con sus lecturas y significados. Puedes dejar la caja cerrada por defecto desde sus ajustes.
- **Conjugaciones:** abre la tabla de conjugación de cualquier verbo o adjetivo y haz clic en una forma para buscarla.
- **Buscar en inglés:** busca "eat" y salen 食べる, 食う, 召し上がる y más.
- **Escrituras y palabras relacionadas:** la entrada muestra qué tan seguida se usa cada escritura de una palabra, y las definiciones enlazan a palabras relacionadas y opuestas.
- **Diccionarios de kanji:** los diccionarios de kanji de Yomitan que subiste ahora aparecen en la tarjeta del kanji.
- **Diccionarios propios:** las cuentas gratis ahora pueden subir 5 en vez de 3.

**Anki**

- **Un botón por forma:** la tarjeta de la palabra puede agregar la forma de diccionario, el kana o la forma que se usa en la frase, y muestra el estado de la tarjeta que ya tienes (nueva, aprendiendo, repaso, suspendida).
- **Ajustes de Anki:** previsualiza tu tarjeta, y configura etiquetas propias, el volumen del audio de la frase y lecturas en hiragana o katakana.
- **Errores más claros:** Nadeshiko te avisa cuando el mazo o el tipo de nota que elegiste no existe en Anki, cuando estás en el teléfono (enviar tarjetas necesita la computadora donde Anki está abierto) y cuando estás en Safari, que bloquea AnkiConnect.
- **Solo lo que de verdad se exportó:** una palabra se guarda como minada solo cuando Anki confirma la tarjeta.

**Herramientas**

- **Menú de Herramientas:** Vocabulario, Kanji, Card Health, Diccionarios, Colecciones y la sincronización con Anki ahora viven juntos en Herramientas. Si antes los encontrabas en Ajustes o en /studio, ahora están en /tools, y los enlaces viejos de /studio siguen funcionando.
- **Progreso de kanji:** una nueva [página de Kanji](/es/tools/kanji) muestra qué tan bien sabes cada kanji, a partir de tus palabras y de tus repasos de Anki, y puede reproducir cómo fue cambiando eso con el tiempo.

**Catálogo**

- **Tarjetas de título:** la lista muestra la sinopsis, las palabras, los personajes y la longitud media de las frases de cada título, con portadas cuadradas para audiolibros y YouTube.
- **Páginas de episodio:** cada episodio tiene su propia página, con sus cifras (tiempo de habla, palabras, kanji, velocidad, dificultad), una línea de tiempo de dónde salen sus palabras, y sus listas de palabras y kanji, donde puedes marcar palabras como sabidas.
- **Últimos títulos añadidos:** filtra la lista de la página de inicio por categoría.

**Sitio y cuenta**

- **Encuestas:** las [encuestas](/es/polls) están abiertas para quien haya iniciado sesión, con un menú nuevo de Comunidad para encuestas y pedidos.
- **Notificaciones:** te avisamos cuando se arregla un reporte que enviaste, o cuando un pedido que votaste se rechaza o se junta con otro.
- **Pedidos:** un pedido hecho con un enlace de AniList y uno con un enlace de MyAnimeList del mismo anime ahora cuentan como el mismo pedido.

Y, como siempre, una lista larga de correcciones, desde resaltados de búsqueda que no coincidían con las palabras hasta números de episodio que no empezaban en 1.

---

## ❤️ Apoyar a Nadeshiko

Nuestros mecenas son una gran parte de por qué pudimos dedicarle tanto tiempo a esta actualización. ¡Gracias!

Con la 3.1.0, esas membresías tienen un nombre nuevo: **Nadeshiko Plus**. Además de los boosts y las funciones de la lista de anime, Plus ahora incluye:

- Búsquedas de gramática e i+1 **ilimitadas**
- Rescates de Card Health **ilimitados**, con sugerencias i+1 y revisiones de dificultad
- **Hasta 15** diccionarios propios
- Alertas de palabras **ilimitadas**

Todo lo nuevo de esta actualización también funciona en una cuenta gratis, con límites diarios:

| | Gratis (con sesión) | Plus |
|---|---|---|
| Búsquedas de gramática | 5 al día | Ilimitadas |
| Búsquedas i+1 | 10 al día | Ilimitadas |
| Rescates de Card Health | 10 al día | Ilimitados |
| Diccionarios propios | 5 | 15 |
| Alertas de palabras activas | 20 | Ilimitadas |

Los límites diarios se reinician a medianoche UTC. Repetir la misma búsqueda de gramática o de i+1 no gasta otra, y encontrar tarjetas en Card Health es gratis; solo cuentan los rescates.

¿Con ganas de probarlo? Seed, el nivel de 5 $, es [gratis por 7 días](/es/plus) en Patreon, así que puedes verlo antes de decidir. Si ya eres mecenas, no tienes que hacer nada: cuando el correo de tu Patreon coincide con el correo verificado de Nadeshiko, la membresía se vincula sola.

Nadeshiko siempre ha sido gratis, y va a seguir así. Ya sea que te unas a Plus, lo compartas con alguien o simplemente lo uses para estudiar, gracias por ser parte de este proyecto. 🌸

---

Tenemos muchas ganas de saber qué te parece la 3.1.0. Para comentarios, sugerencias o preguntas, usa el botón de Feedback en el sitio, únete a nosotros en [Discord](https://discord.gg/KBeDmTUKZX) o escríbenos a contact@nadeshiko.co.
