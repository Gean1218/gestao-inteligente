import pathlib, re, shutil

svc = pathlib.Path("src/main/java/com/exemplo/bot/service/BotMenuService.java")
cfg = pathlib.Path("src/main/resources/application.properties")

s = svc.read_text(encoding="utf-8")
ini = s.index("    private final Map<String, String> usuarios")
fim = s.index("    public Resposta responder(")
s = s[:ini] + """    public BotMenuService(GestaoRepository repo) {
        this.repo = repo;
    }

""" + s[fim:]
s = s.replace("usuarios.get(chave(telefone));", "repo.donoPorTelefone(telefone).orElse(null);")
s = s[:s.index("    /** DDD + 8")].rstrip() + "\n}\n"
for imp in ("java.util.HashMap", "java.util.Map", "org.springframework.beans.factory.annotation.Value"):
    s = s.replace("import " + imp + ";\n", "")

c = cfg.read_text(encoding="utf-8")
c = re.sub(r"(# telefone:id_do_empreendedor[^\n]*\n)?whatsapp\.usuarios=[^\n]*\n", "", c)

svc.write_text(s, encoding="utf-8")
cfg.write_text(c, encoding="utf-8")
print("Arquivos corrigidos.")
