/** One answer with every construct in it, as models write them. */
export const FIXTURE = `## Pane semplice

Servono **circa tre ore**, quasi tutte di *riposo*. ~~Quattro~~

### Ingredienti
- 500 g di farina
- 350 g di acqua
  - tiepida, non calda
- 10 g di sale

### Passi
1. Impasta per dieci minuti.
2. Lascia lievitare due ore:
   \`\`\`bash
   sleep 7200 # due ore
   \`\`\`
3. Cuoci a \`220 °C\` per 40 minuti.

> Se la crosta scurisce troppo,
> copri con un foglio di alluminio.

Spazio indicativo:
| Formato | Una foto | Mille foto |
|---------|---------:|-----------:|
| JPEG | 4 MB | 4 GB |
| RAW | 25 MB | 25 GB |

---

\`\`\`bash
n=1
for f in *.jpg; do
  mv "$f" "foto-$n.jpg"

  n=$((n+1))
done
\`\`\`

Altro nella [guida ai formati](https://example.org/guide/formati-foto).<br>Fine: 2 * 3 = 6, <b>no</b>.
`
