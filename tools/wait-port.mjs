// Wait until an HTTP port accepts connections (up to 30s). Usage: node tools/wait-port.mjs 4174
const port = Number(process.argv[2] || 4174);
const deadline = Date.now() + 30000;
while (Date.now() < deadline) {
  try {
    const res = await fetch(`http://localhost:${port}/`);
    if (res.ok) { console.log('UP'); process.exit(0); }
  } catch { /* not up yet */ }
  await new Promise((r) => setTimeout(r, 500));
}
console.log('DOWN');
process.exit(1);