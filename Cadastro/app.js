const supabaseClient = window.supabaseClient;
const views = ["view-auth", "view-profile"];
const signupIntentKey = "signup-intent";
const redirectTo = window.location.origin + window.location.pathname;
const editingProfile = new URLSearchParams(window.location.search).get("perfil") === "editar";

let handlingSession = false;
let handledUserId = null;
let existingProfileId = null;

const getElement = (id) => document.getElementById(id);

function showView(viewId) {
  views.forEach((id) => {
    getElement(id).hidden = id !== viewId;
  });
}

function showMessage(id, text, kind) {
  const element = getElement(id);
  element.textContent = text || "";
  element.className = "msg" + (kind ? ` ${kind}` : "");
}

function setAuthMode(isLogin) {
  getElement("tab-login").setAttribute("aria-selected", isLogin);
  getElement("tab-signup").setAttribute("aria-selected", !isLogin);
  getElement("google-button-label").textContent = isLogin ? "Entrar com Google" : "Cadastrar com Google";
  getElement("auth-submit-label").textContent = isLogin ? "Entrar" : "Criar conta";
  getElement("auth-password").autocomplete = isLogin ? "current-password" : "new-password";
  showMessage("auth-msg", "");
}

getElement("tab-login").onclick = () => setAuthMode(true);
getElement("tab-signup").onclick = () => setAuthMode(false);

getElement("form-auth").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  const isSignup = getElement("tab-signup").getAttribute("aria-selected") === "true";
  const email = getElement("auth-email").value.trim();
  const password = getElement("auth-password").value;
  button.disabled = true;
  showMessage("auth-msg", "");

  try {
    if (isSignup) {
      sessionStorage.setItem(signupIntentKey, "true");
      const { data, error } = await supabaseClient.auth.signUp({
        email,
        password,
        options: {
          data: { cadastro_pendente: true },
          emailRedirectTo: redirectTo
        }
      });

      if (error) {
        sessionStorage.removeItem(signupIntentKey);
        showMessage("auth-msg", translateError(error), "err");
      } else if (data.session) {
        await handleSession(data.session);
      } else {
        showMessage("auth-msg", "Cadastro iniciado. Confirme o link enviado para seu e-mail para continuar.", "ok");
      }
    } else {
      const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
      if (error) showMessage("auth-msg", translateError(error), "err");
    }
  } finally {
    button.disabled = false;
  }
});

getElement("btn-google").onclick = async (event) => {
  const button = event.currentTarget;
  const isSignup = getElement("tab-signup").getAttribute("aria-selected") === "true";
  if (isSignup) sessionStorage.setItem(signupIntentKey, "true");
  else sessionStorage.removeItem(signupIntentKey);

  button.disabled = true;
  const { error } = await supabaseClient.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo }
  });

  if (error) {
    sessionStorage.removeItem(signupIntentKey);
    button.disabled = false;
    showMessage("auth-msg", translateError(error), "err");
  }
};

async function signOut() {
  await supabaseClient.auth.signOut();
}

getElement("profile-logout").onclick = signOut;
getElement("profile-cancel").onclick = () => {
  window.location.href = "../painel/index.html";
};

supabaseClient.auth.onAuthStateChange((_event, session) => {
  setTimeout(() => handleSession(session), 0);
});

async function handleSession(session) {
  if (!session) {
    showView("view-auth");
    return;
  }

  const user = session.user;
  if (handlingSession || handledUserId === user.id) return;

  handlingSession = true;
  try {
    const { data: profile, error } = await supabaseClient
      .from("empreendedor")
      .select("id, nome, nome_negocio, whatsapp")
      .eq("auth_user_id", user.id)
      .maybeSingle();

    if (error) {
      showView("view-auth");
      return showMessage("auth-msg", "Não foi possível carregar seu perfil: " + error.message, "err");
    }

    if (profile) {
      if (editingProfile) {
        showProfileForEditing(profile);
        handledUserId = user.id;
        return;
      }

      sessionStorage.removeItem(signupIntentKey);
      handledUserId = user.id;
      return openDashboard();
    }

    const isSignup = sessionStorage.getItem(signupIntentKey) === "true"
      || user.user_metadata?.cadastro_pendente === true;
    if (!isSignup) {
      sessionStorage.removeItem(signupIntentKey);
      const { error: logoutError } = await supabaseClient.auth.signOut();
      showView("view-auth");
      return showMessage("auth-msg", logoutError
        ? "Esta conta não tem cadastro concluído e não foi possível encerrar a sessão. Saia da conta e tente novamente."
        : "Esta conta ainda não tem cadastro concluído. Selecione Cadastrar para criar seu acesso.", "err");
    }

    handledUserId = user.id;
    const metadata = user.user_metadata || {};
    getElement("p-nome").value = metadata.full_name || metadata.name || "";
    getElement("p-negocio").value = "";
    getElement("p-whatsapp").value = "";
    showView("view-profile");
  } finally {
    handlingSession = false;
  }
}

function showProfileForEditing(profile) {
  existingProfileId = profile.id;
  getElement("p-nome").value = profile.nome || "";
  getElement("p-negocio").value = profile.nome_negocio || "";
  getElement("p-whatsapp").value = profile.whatsapp || "";
  document.querySelector("#view-profile h1").textContent = "Dados do negócio";
  document.querySelector("#view-profile .sub").textContent = "Atualize os dados usados para identificar seu negócio no sistema e no WhatsApp.";
  getElement("profile-submit").textContent = "Salvar alterações";
  getElement("profile-cancel").hidden = false;
  showView("view-profile");
}

function normalizeWhatsApp(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length < 10 || digits.length > 15) {
    throw new Error("Informe um número de WhatsApp válido, incluindo o código do país.");
  }
  return digits;
}

async function saveProfile(user, fields) {
  const result = existingProfileId
    ? await supabaseClient.from("empreendedor")
      .update(fields)
      .eq("id", existingProfileId)
      .eq("auth_user_id", user.id)
      .select("id")
      .maybeSingle()
    : await supabaseClient.from("empreendedor")
      .insert({ auth_user_id: user.id, email: user.email, ...fields })
      .select("id")
      .single();
  const { data, error } = result;

  if (error) {
    showMessage("profile-msg", "Erro ao salvar: " + error.message, "err");
    return false;
  }
  if (!data) {
    showMessage("profile-msg", "O perfil não foi atualizado. Verifique se sua conta tem permissão para atualizar o cadastro.", "err");
    return false;
  }
  return true;
}

getElement("form-profile").addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = getElement("p-nome").value.trim();
  const businessName = getElement("p-negocio").value.trim();

  if (!name || !businessName) {
    return showMessage("profile-msg", "Preencha seu nome e o nome do negócio.", "err");
  }

  let whatsapp;
  try {
    whatsapp = normalizeWhatsApp(getElement("p-whatsapp").value);
  } catch (error) {
    return showMessage("profile-msg", error.message, "err");
  }

  const { data: { user } } = await supabaseClient.auth.getUser();
  if (!user) {
    return showMessage("profile-msg", "Não foi possível identificar sua conta. Entre novamente.", "err");
  }

  const button = event.submitter;
  button.disabled = true;
  const saved = await saveProfile(user, { nome: name, nome_negocio: businessName, whatsapp });
  button.disabled = false;

  if (saved) {
    sessionStorage.removeItem(signupIntentKey);
    openDashboard();
  }
});

function openDashboard() {
  window.location.href = "../painel/index.html";
}

supabaseClient.auth.getSession().then(({ data }) => handleSession(data.session));

function translateError(error) {
  const message = (error.message || "").toLowerCase();
  if (message.includes("rate limit")) return "Muitas tentativas. Aguarde alguns minutos.";
  if (message.includes("invalid login credentials")) {
    return "E-mail ou senha incorretos. Se ainda não tem cadastro, faça seu cadastro.";
  }
  if (message.includes("already registered") || message.includes("user already exists")) {
    return "Este e-mail já tem cadastro. Selecione Entrar para acessar sua conta.";
  }
  return error.message;
}
