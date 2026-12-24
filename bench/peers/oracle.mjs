// Independent, read-only JS calculations from the field-fixes benchmark.
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const {calculate,openDay,theDay}=await import(pathToFileURL(resolve(process.argv[2],'bench/whatif/plain.js')));
const flights=openDay(40), words=[];
let late=0,cancel=0,word=0;
for(let i=0; i<55000; ++i) {
  const delay=i<50000, k=(delay?i:i-50000)*7%240;
  const pass=delay ? calculate.late(flights,k,20+i*11%180,200) : calculate.cancel(flights,k,700);
  if(pass) {if(delay) ++late; else ++cancel;}
  word=word*2+Number(pass);
  if(i%50===49){words.push(word);word=0;}
}
console.log(JSON.stringify({day:theDay(flights),late,cancel,words}));
