import { bootRewrite } from "./rewrite/main";

const rootEl = document.getElementById("root");
if (rootEl) {
  void bootRewrite(rootEl);
} else {
  document.body.textContent = "Não consegui abrir o Maloria. Recarregue a página.";
}
