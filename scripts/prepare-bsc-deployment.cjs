const { main } = require('./deploy-controller.cjs');

main(['prepare', ...process.argv.slice(2)]).catch((error) => {
  console.error(error.shortMessage || error.message);
  process.exitCode = 1;
});
