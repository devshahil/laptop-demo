const fs = require('fs');
let c = fs.readFileSync('src/App.tsx', 'utf8');
c = c.replace(/'Authorization': sessionToken/g, "'Authorization': 'Bearer ' + sessionToken");
c = c.replace(/'Authorization': token/g, "'Authorization': 'Bearer ' + token");
c = c.replace(/'Authorization': user\.email/g, "'Authorization': 'Bearer ' + localStorage.getItem('reboot_session')");
c = c.replace(/localStorage\.setItem\('reboot_session', d\.user\.email\);/g, "localStorage.setItem('reboot_session', d.token);");
fs.writeFileSync('src/App.tsx', c);
