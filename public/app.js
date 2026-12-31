const $ = (id) => document.getElementById(id);
const connectView = $("connect-view");
const accountView = $("account-view");
const connectButton = $("connect-button");
const apiKeyInput = $("api-key");
const message = $("message");

function showMessage(text, success = false) {
  message.textContent = text;
  message.className = success ? "message success" : "message";
}
function setConnected(user) {
  connectView.hidden = true;
  accountView.hidden = false;
  $("top-status").textContent = "ПОДКЛЮЧЕНО";
  document.querySelector(".status").classList.add("connected");
  const name = [user.first_name, user.last_name].filter(Boolean).join(" ") || user.username || "HeyGen user";
  $("user-name").textContent = name;
  $("user-email").textContent = user.email || "Аккаунт HeyGen";
  $("avatar-letter").textContent = (name[0] || "H").toUpperCase();
  $("billing-type").textContent = user.billing_type || "—";
  const balance = user.wallet?.remaining_balance;
  $("balance").textContent = balance == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: user.wallet.currency || "USD" }).format(balance);
  $("plan").textContent = user.subscription?.plan || (user.usage_based ? "Usage based" : "—");
}
function setDisconnected() {
  connectView.hidden = false;
  accountView.hidden = true;
  $("top-status").textContent = "НЕ ПОДКЛЮЧЕНО";
  document.querySelector(".status").classList.remove("connected");
  apiKeyInput.value = "";
}
async function api(path, options = {}) {
  const response = await fetch(path, { credentials: "same-origin", ...options, headers: { "content-type": "application/json", ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Не удалось выполнить запрос.");
  return data;
}
connectButton.addEventListener("click", async () => {
  const apiKey = apiKeyInput.value.trim();
  if (!apiKey) { showMessage("Сначала введи API-ключ."); return; }
  connectButton.disabled = true;
  connectButton.querySelector("span").textContent = "Проверяем ключ…";
  showMessage("");
  try {
    const data = await api("/api/connect", { method: "POST", body: JSON.stringify({ apiKey }) });
    apiKeyInput.value = "";
    setConnected(data.user);
  } catch (error) {
    showMessage(error.message);
  } finally {
    connectButton.disabled = false;
    connectButton.querySelector("span").textContent = "Подключить аккаунт";
  }
});
$("toggle-key").addEventListener("click", () => {
  const visible = apiKeyInput.type === "text";
  apiKeyInput.type = visible ? "password" : "text";
  $("toggle-key").textContent = visible ? "ПОКАЗАТЬ" : "СКРЫТЬ";
});
$("disconnect-button").addEventListener("click", async () => {
  try { await api("/api/logout", { method: "POST", body: "{}" }); setDisconnected(); }
  catch (error) { showMessage(error.message); }
});
api("/api/me").then((data) => data.connected ? setConnected(data.user) : setDisconnected()).catch(() => setDisconnected());
