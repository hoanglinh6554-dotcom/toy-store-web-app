const app = require('./app');
const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`Toy Shop chạy tại http://localhost:${port}`));
