package com.exemplo.bot.controller;

import com.exemplo.bot.service.BotMenuService;
import com.exemplo.bot.service.WhatsAppService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class WebhookController {

    private static final Logger log = LoggerFactory.getLogger(WebhookController.class);

    private final WhatsAppService servicoWhatsApp;
    private final BotMenuService servicoMenu;
    private final ObjectMapper mapeadorJson;
    private final String tokenVerificacao;
    private final String segredoAplicativo;

    private final ExecutorService executorWebhook = Executors.newVirtualThreadPerTaskExecutor();

    private final Set<String> idsMensagensProcessadas = Collections.synchronizedSet(
            Collections.newSetFromMap(new LinkedHashMap<String, Boolean>() {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, Boolean> eldest) {
                    return size() > 1000;
                }
            }));

    public WebhookController(WhatsAppService whatsapp, BotMenuService menu, ObjectMapper json,
                             @Value("${whatsapp.verify-token}") String verifyToken,
                             @Value("${whatsapp.app-secret}") String appSecret) {
        this.servicoWhatsApp = whatsapp;
        this.servicoMenu = menu;
        this.mapeadorJson = json;
        this.tokenVerificacao = verifyToken;
        this.segredoAplicativo = appSecret;
    }

    @GetMapping("/webhook")
    public ResponseEntity<String> verificar(@RequestParam("hub.mode") String modo,
                                            @RequestParam("hub.verify_token") String token,
                                            @RequestParam("hub.challenge") String desafio) {
        if ("subscribe".equals(modo) && tokenVerificacao.equals(token)) {
            return ResponseEntity.ok(desafio);
        }
        return ResponseEntity.status(403).build();
    }

    @PostMapping("/webhook")
    public ResponseEntity<Void> receber(
            @RequestBody byte[] corpo,
            @RequestHeader(value = "X-Hub-Signature-256", required = false) String assinatura)
            throws IOException, GeneralSecurityException {
        if (!signatureIsValid(corpo, assinatura)) {
            return ResponseEntity.status(401).build();
        }
        JsonNode mensagem = mapeadorJson.readTree(corpo).path("entry").path(0)
                .path("changes").path(0)
                .path("value").path("messages").path(0);

        if ("text".equals(mensagem.path("type").asText())
                && idsMensagensProcessadas.add(mensagem.path("id").asText())) {
            String de = mensagem.path("from").asText();
            String texto = mensagem.path("text").path("body").asText();
            executorWebhook.submit(() -> atender(de, texto));
        }
        return ResponseEntity.ok().build();
    }

    private void atender(String de, String texto) {
        try {
            var r = servicoMenu.responder(de, texto);
            if (r.arquivo() == null) {
                servicoWhatsApp.enviarTexto(de, r.texto());
            } else {
                servicoWhatsApp.enviarDocumento(de, r.nomeArquivo(), r.arquivo(), r.texto());
            }
        } catch (Exception e) {
            log.error("Erro ao atender mensagem de {}", de, e);
            try {
                servicoWhatsApp.enviarTexto(de, "Tive um problema agora. Tente de novo em instantes.");
            } catch (Exception ignorada) {
                log.error("Também não consegui avisar o usuário", ignorada);
            }
        }
    }

    private boolean signatureIsValid(byte[] corpo, String assinatura) throws GeneralSecurityException {
        if (assinatura == null) {
            return false;
        }
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(segredoAplicativo.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        String esperada = "sha256=" + HexFormat.of().formatHex(mac.doFinal(corpo));
        return MessageDigest.isEqual(esperada.getBytes(StandardCharsets.UTF_8),
                assinatura.getBytes(StandardCharsets.UTF_8));
    }
}