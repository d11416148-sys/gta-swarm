// Bundles index.html + css + three.js + all swarm modules into ONE offline html file.
const fs = require('fs');
let html = fs.readFileSync('index.html', 'utf8');
const safe = s => s.replace(/<\/script/gi, '<\/script');
html = html.replace(/<link rel="stylesheet" href="style.css">/, () => '<style>' + fs.readFileSync('style.css', 'utf8') + '</style>');
html = html.replace(/<script src="([^"]+)"><\/script>/g, (m, src) => '<script>/* ' + src + ' */\n' + safe(fs.readFileSync(src, 'utf8')) + '\n</script>');
fs.writeFileSync('GTA-SWARM-single.html', html);
console.log('built', (html.length / 1024).toFixed(0) + ' KB');
