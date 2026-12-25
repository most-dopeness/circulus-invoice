// Circulus Invoice, Testnet copy: hands every request to the main "circulus-invoice"
// Worker. The main Worker sees this address and answers as the Testnet app
// (Testnet domain key, Testnet API key, Testnet database).
export default {
  fetch(request, env) {
    return env.MAIN.fetch(request);
  },
};
