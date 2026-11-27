/* ==========================================================
   loopy.js
   Contas, login, sessão, redefinição de senha e perfil.
   Os dados ficam no localStorage do navegador.
   ========================================================== */

/* ----------------------------------------------------------
   1. Constantes
   ---------------------------------------------------------- */
const INTERESSES = [
    "Café", "Séries", "Trilhas", "Música", "Viagem", "Gastronomia",
    "Arte", "Fotografia", "Livros", "Cinema", "Natureza", "Leitura"
];

const CHAVE_USUARIOS = "loopyUsuarios";
const CHAVE_SESSAO = "loopySessao";
const ITERACOES_HASH = 100000;

/* ----------------------------------------------------------
   2. Armazenamento
   ---------------------------------------------------------- */
function lerUsuarios() {
    try {
        return JSON.parse(localStorage.getItem(CHAVE_USUARIOS)) || [];
    } catch (erro) {
        return [];
    }
}

function gravarUsuarios(lista) {
    localStorage.setItem(CHAVE_USUARIOS, JSON.stringify(lista));
}

function normalizarEmail(email) {
    return String(email || "").trim().toLowerCase();
}

function buscarUsuarioPorEmail(email) {
    const alvo = normalizarEmail(email);
    return lerUsuarios().find(function (u) { return u.email === alvo; }) || null;
}

/* ----------------------------------------------------------
   3. Sessão
   ---------------------------------------------------------- */
function iniciarSessao(email) {
    localStorage.setItem(CHAVE_SESSAO, normalizarEmail(email));
}

function encerrarSessao() {
    localStorage.removeItem(CHAVE_SESSAO);
}

function usuarioLogado() {
    const email = localStorage.getItem(CHAVE_SESSAO);
    return email ? buscarUsuarioPorEmail(email) : null;
}

function sair() {
    encerrarSessao();
    window.location.href = "login.html";
}

function exigirLogin() {
    const usuario = usuarioLogado();
    if (!usuario) {
        window.location.href = "login.html";
        return null;
    }
    return usuario;
}

function exigirPerfilCompleto() {
    const usuario = exigirLogin();
    if (usuario && !usuario.onboardingCompleto) {
        window.location.href = "onboarding.html";
    }
    return usuario;
}

function paginaInicialDoUsuario(usuario) {
    if (!usuario) return "login.html";
    return usuario.onboardingCompleto ? "descobrir.html" : "onboarding.html";
}

/* ----------------------------------------------------------
   4. Senha (PBKDF2 com salt)
   ---------------------------------------------------------- */
function bytesParaHex(bytes) {
    return Array.from(bytes, function (b) {
        return b.toString(16).padStart(2, "0");
    }).join("");
}

function hexParaBytes(hex) {
    return Uint8Array.from(hex.match(/.{2}/g), function (h) {
        return parseInt(h, 16);
    });
}

async function gerarHash(senha, saltHex) {
    const salt = saltHex ? hexParaBytes(saltHex) : crypto.getRandomValues(new Uint8Array(16));
    const chave = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(senha),
        "PBKDF2",
        false,
        ["deriveBits"]
    );
    const bits = await crypto.subtle.deriveBits(
        { name: "PBKDF2", salt: salt, iterations: ITERACOES_HASH, hash: "SHA-256" },
        chave,
        256
    );
    return {
        salt: bytesParaHex(salt),
        hash: bytesParaHex(new Uint8Array(bits))
    };
}

async function senhaConfere(senha, usuario) {
    const resultado = await gerarHash(senha, usuario.salt);
    return resultado.hash === usuario.senhaHash;
}

/* ----------------------------------------------------------
   5. Conta: criar, entrar e redefinir senha
   Todas retornam { ok: true } ou { ok: false, erro: "..." }
   ---------------------------------------------------------- */
async function criarConta(dados) {
    const email = normalizarEmail(dados.email);

    if (buscarUsuarioPorEmail(email)) {
        return { ok: false, erro: "Já existe uma conta com este e-mail." };
    }

    const senha = await gerarHash(dados.senha);
    const usuario = {
        nome: String(dados.nome || "").trim(),
        email: email,
        nascimento: dados.nascimento || "",
        genero: dados.genero || "Outro",
        salt: senha.salt,
        senhaHash: senha.hash,
        onboardingCompleto: false,
        perfil: null,
        criadoEm: new Date().toISOString()
    };

    const lista = lerUsuarios();
    lista.push(usuario);
    gravarUsuarios(lista);
    iniciarSessao(email);

    return { ok: true, usuario: usuario };
}

async function entrar(email, senha) {
    const usuario = buscarUsuarioPorEmail(email);

    if (!usuario || !(await senhaConfere(senha, usuario))) {
        return { ok: false, erro: "E-mail ou senha incorretos." };
    }

    iniciarSessao(usuario.email);
    return { ok: true, usuario: usuario };
}

async function redefinirSenha(email, nascimento, novaSenha) {
    const alvo = normalizarEmail(email);

    if (!alvo) {
        return { ok: false, erro: "Informe um e-mail." };
    }
    if (!nascimento) {
        return { ok: false, erro: "Informe sua data de nascimento." };
    }
    if (!novaSenha || novaSenha.length < 8) {
        return { ok: false, erro: "A nova senha deve ter no mínimo 8 caracteres." };
    }

    const lista = lerUsuarios();
    const indice = lista.findIndex(function (u) { return u.email === alvo; });

    // Conta não existe: cria uma nova com a senha informada (protótipo)
    if (indice === -1) {
        const senha = await gerarHash(novaSenha);
        lista.push({
            nome: alvo.split("@")[0],
            email: alvo,
            nascimento: nascimento,
            genero: "Outro",
            salt: senha.salt,
            senhaHash: senha.hash,
            onboardingCompleto: false,
            perfil: null,
            criadoEm: new Date().toISOString()
        });
        gravarUsuarios(lista);
        return { ok: true };
    }

    // Conta existe: confere a data de nascimento (se já estiver salva) e troca a senha
    if (lista[indice].nascimento && lista[indice].nascimento !== nascimento) {
        return { ok: false, erro: "A data de nascimento não confere com a conta." };
    }

    const senha = await gerarHash(novaSenha);
    lista[indice].salt = senha.salt;
    lista[indice].senhaHash = senha.hash;
    if (!lista[indice].nascimento) lista[indice].nascimento = nascimento;
    gravarUsuarios(lista);

    return { ok: true };
}

/* ----------------------------------------------------------
   6. Dados do usuário logado
   ---------------------------------------------------------- */
function atualizarUsuario(dados) {
    const atual = usuarioLogado();
    if (!atual) return false;

    const lista = lerUsuarios();
    const indice = lista.findIndex(function (u) { return u.email === atual.email; });
    if (indice === -1) return false;

    try {
        lista[indice] = Object.assign({}, lista[indice], dados);
        gravarUsuarios(lista);
        return true;
    } catch (erro) {
        return false;
    }
}

function arrobaEmUso(arroba, emailAtual) {
    const alvo = String(arroba || "").toLowerCase();
    const meuEmail = normalizarEmail(emailAtual);

    return lerUsuarios().some(function (u) {
        return u.email !== meuEmail && u.perfil && u.perfil.usuario === alvo;
    });
}

/* ----------------------------------------------------------
   7. Imagens
   Reduz a foto antes de salvar para não estourar o armazenamento.
   ---------------------------------------------------------- */
function reduzirImagem(arquivo, tamanhoMaximo, callback) {
    const leitor = new FileReader();

    leitor.onload = function () {
        const imagem = new Image();

        imagem.onload = function () {
            const escala = Math.min(1, tamanhoMaximo / Math.max(imagem.width, imagem.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.round(imagem.width * escala);
            canvas.height = Math.round(imagem.height * escala);
            canvas.getContext("2d").drawImage(imagem, 0, 0, canvas.width, canvas.height);
            callback(canvas.toDataURL("image/jpeg", 0.8));
        };

        imagem.src = leitor.result;
    };

    leitor.readAsDataURL(arquivo);
}

/* ----------------------------------------------------------
   8. Perfil: dados do onboarding
   Devolve o que foi preenchido no onboarding, ou null.
   ---------------------------------------------------------- */
function carregarDadosDoOnboarding() {
    const usuario = usuarioLogado();
    if (!usuario || !usuario.perfil) return null;
    return usuario.perfil;
}