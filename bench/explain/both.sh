#!/bin/sh
# Two halves side by side: both.sh <positions.json> <results.json>
cd "$(dirname "$0")/../.." || exit 1
node bench/explain/explain.mjs "$1" "$2.1" 1/2 & a=$!
node bench/explain/explain.mjs "$1" "$2.2" 2/2 & b=$!
wait $a && wait $b || exit 1
node -e 'const fs=require("fs"),f=process.argv[1],[a,b]=[1,2].map(n=>JSON.parse(fs.readFileSync(f+"."+n)));
const r=a.flatMap((x,i)=>b[i]?[x,b[i]]:[x]);fs.writeFileSync(f,"[\n"+r.map(x=>" "+JSON.stringify(x)).join(",\n")+"\n]\n");[1,2].forEach(n=>fs.unlinkSync(f+"."+n))' "$2"
