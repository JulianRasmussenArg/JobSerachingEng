using System.Text.Json.Nodes;
using static JobAgent.Tests.Helpers;

namespace JobAgent.Tests;

public class OfferTests
{
    [Fact]
    public void MapsTheDraftToTheCvGeneratorFormat()
    {
        var o = Offer.ToOffer(Parse(Good()), 3);
        Assert.Equal("03 Northwind Freight", (string)o["folder"]!);
        Assert.Equal("Hiring, 1:1s, feedback and career growth.", (string)o["bullets"]!["em"]![0]!);
        Assert.Equal("People leadership", (string)o["comp"]![0]![0]!);
        Assert.Equal("hiring, 1:1s, feedback and career growth", (string)o["comp"]![0]![1]!);
        Assert.False((bool)o["letter"]!["es"]!);
        Assert.Equal(4, o["letter"]!["paras"]!.AsArray().Count);
    }

    [Fact]
    public void ASpanishLetter()
    {
        var d = Good();
        d["draft"]!["letter"]!["language"] = "es";
        Assert.True((bool)Offer.ToOffer(Parse(d))["letter"]!["es"]!);
    }

    [Fact]
    public void TheFolderNameKeepsAccentsAndDropsSymbols()
    {
        var d = Good();
        d["company"] = "Café/Norte & Co.";
        Assert.Equal("01 CaféNorte  Co.", (string)Offer.ToOffer(Parse(d))["folder"]!);
    }

    [Fact]
    public void NoDraftThrows()
    {
        var d = Good();
        d["fit"] = "no";
        d["hard_filters_failed"] = new JsonArray("Hybrid");
        d["draft"] = null;
        Assert.Contains("no draft", Assert.Throws<ArgumentException>(() => Offer.ToOffer(Parse(d))).Message);
    }
}
