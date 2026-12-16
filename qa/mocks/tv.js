// Runs a mock TV on this PC on the real ports, for the app on an emulator (the PC is 10.0.2.2 there).
//   node qa/mocks/tv.js samsung|lg|androidtv|roku|firetv [quirk=value …]      e.g. node qa/mocks/tv.js samsung answer=deny slowMs=800
// Listens on 127.0.0.1 only: the emulator reaches it, nothing on the home network does.
// Then type: box [text] · nobox · idle [silent] (Fire TV) · cut · off · on · forget · cert · show · set quirk=value · quit
const readline = require('node:readline');
const { startSamsung } = require('./samsung');
const { startLg } = require('./lg');
const { startAndroidTv } = require('./androidtv');
const { startRoku } = require('./roku');
const { startFireTv } = require('./firetv');

const KINDS = {
  samsung: [startSamsung, { api: 8001, tls: 8002 }],
  lg: [startLg, { plain: 3000, tls: 3001 }],
  androidtv: [startAndroidTv, { remote: 6466, pairing: 6467 }],
  roku: [startRoku, { ecp: 8060 }],
  firetv: [startFireTv, { api: 8080, dial: 8009, desc: 60000 }],
};
const read = (words) =>
  Object.fromEntries(
    words.map((w) => {
      const [k, v] = w.split('=');
      return [k, v === 'true' ? true : v === 'false' ? false : /^\d+$/.test(v) ? Number(v) : v];
    }),
  );

async function main() {
  const [kind, ...quirks] = process.argv.slice(2);
  const [start, ports] = KINDS[kind] ?? [];
  if (!start) throw new Error(`which TV? ${Object.keys(KINDS).join(', ')}`);
  const mock = await start({ ports, ...read(quirks) });
  console.log(`${kind} mock on 127.0.0.1`, ports, mock.q);
  let before = '';
  const show = () => {
    // The mock's own test texts only; there is no real user behind it.
    const now = JSON.stringify(mock.tv);
    if (now !== before) console.log(new Date().toISOString().slice(11, 23), now);
    before = now;
  };
  setInterval(show, 300);
  for await (const line of readline.createInterface({ input: process.stdin })) {
    const [word, ...rest] = line.trim().split(' ');
    if (word === 'box') mock.openBox(rest.join(' '));
    else if (word === 'nobox') mock.closeBox();
    else if (word === 'idle') mock.idle?.(rest[0]);
    else if (word === 'cut') mock.cut();
    else if (word === 'off') await mock.off();
    else if (word === 'on') await mock.on();
    else if (word === 'forget') mock.forgetPhones();
    else if (word === 'cert') await mock.newCertificate();
    else if (word === 'set') Object.assign(mock.q, read(rest));
    else if (word === 'show') before = '';
    else if (word === 'quit') process.exit(0);
    if (word) console.log('ok', word);
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
