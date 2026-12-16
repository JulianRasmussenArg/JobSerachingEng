package dev.jobagent;

import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.jobagent.Schema.Draft;
import dev.jobagent.Schema.FitAnalysis;
import dev.jobagent.Schema.Item;
import dev.jobagent.Schema.Language;
import dev.jobagent.Schema.Letter;
import dev.jobagent.Schema.RoleBullets;
import java.util.List;

/**
 * Turns the agent's draft into the offer format cv-generator prints to PDF.
 *
 * The PDF builder is Python: write the offer as JSON and print it with
 * {@code python cv-generator/print_offer.py offer.json OUT_DIR} (the CLI's --pdf does this).
 */
public final class Offer {
    private Offer() {}

    private static final JsonNodeFactory F = JsonNodeFactory.instance;

    public static ObjectNode toOffer(FitAnalysis a) {
        return toOffer(a, 1);
    }

    public static ObjectNode toOffer(FitAnalysis a, int number) {
        Draft d = a.draft().orElseThrow(() -> new IllegalArgumentException("no draft: the post failed a hard filter"));
        Letter l = d.letter();
        String name = a.company().replaceAll("(?U)[^\\w .-]", "");
        name = name.substring(0, Math.min(40, name.length())).strip();

        ObjectNode o = F.objectNode();
        o.put("folder", String.format("%02d %s", number, name));
        o.put("company", a.company());
        o.put("role", a.role());
        o.put("headline", d.headline());
        o.set("summary", strings(d.summary()));
        o.set("comp", pairs(d.competencies()));
        ObjectNode bullets = o.putObject("bullets");
        for (RoleBullets rb : d.bullets()) bullets.set(rb.role(), strings(rb.bullets()));
        o.set("skills", pairs(d.skills()));
        ObjectNode letter = o.putObject("letter");
        letter.put("es", l.language() == Language.es);
        letter.put("to", l.company());
        letter.put("re", l.role());
        letter.put("salut", l.company());
        letter.set("paras", strings(l.paragraphs()));
        return o;
    }

    private static ArrayNode strings(List<String> xs) {
        ArrayNode arr = F.arrayNode();
        xs.forEach(arr::add);
        return arr;
    }

    private static ArrayNode pairs(List<Item> items) {
        ArrayNode arr = F.arrayNode();
        for (Item i : items) arr.addArray().add(i.name()).add(i.detail());
        return arr;
    }
}
