package dev.jobagent;

import static dev.jobagent.Helpers.good;
import static dev.jobagent.Helpers.parse;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;

class OfferTest {
    @Test
    void mapsTheDraftToTheCvGeneratorFormat() {
        ObjectNode o = Offer.toOffer(parse(good()), 3);
        assertEquals("03 Northwind Freight", o.get("folder").asText());
        assertEquals("Hiring, 1:1s, feedback and career growth.", o.get("bullets").get("em").get(0).asText());
        assertEquals("People leadership", o.get("comp").get(0).get(0).asText());
        assertEquals("hiring, 1:1s, feedback and career growth", o.get("comp").get(0).get(1).asText());
        assertEquals(false, o.get("letter").get("es").asBoolean());
        assertEquals(4, o.get("letter").get("paras").size());
    }

    @Test
    void aSpanishLetter() {
        ObjectNode d = good();
        ((ObjectNode) d.get("draft").get("letter")).put("language", "es");
        assertTrue(Offer.toOffer(parse(d)).get("letter").get("es").asBoolean());
    }

    @Test
    void theFolderNameKeepsAccentsAndDropsSymbols() {
        ObjectNode d = good().put("company", "Café/Norte & Co.");
        assertEquals("01 CaféNorte  Co.", Offer.toOffer(parse(d)).get("folder").asText());
    }

    @Test
    void noDraftThrows() {
        ObjectNode d = good().put("fit", "no");
        d.putArray("hard_filters_failed").add("Hybrid");
        d.putNull("draft");
        var e = assertThrows(IllegalArgumentException.class, () -> Offer.toOffer(parse(d)));
        assertTrue(e.getMessage().contains("no draft"));
    }
}
