"""Puts every official event code into one category and writes event-codes.csv. Anything unassigned is an error."""
import csv, fnmatch, sys
GROUPS = {
 'Step': 'AAB AALB ABA ABB AE AGA AGB AH AI ERA0 FG FH FHA FHB FI FT0 FY0 FYD FYG FZA FZB FZC HA HAP HF HG IAA IAAA IAB IAC IAD IAE IAF ID IO IQB IQC NHA NHB NHC OC PA PAA PAAM TA WK WL',
 'Action': 'AJA AJB AJC ALC ALD AMC AMD AOA AOB AOC FA FB0 FBA FBB FBC FC FCA0 FCB0 FD FE FJ FKA FKB FL FM FNA FQ FQB FU FV HB IBA IBB IBE ICA II IK IKE IKF IKP IL IM IMAF IN IU IV IWA IWB IWC IWF IWG IXAA IXAB IXB IXC IYA JB LFA LFC MFA NA NC ND NI NK',
 'Decision': 'ACC AF AFAA AFAB AFAC AFAD AFAE AFAI AFB? AFC? AFD? AFEA AFFA AFZZ ALA ALB DA DAEA DB DC DD DE DF DG DH DI DJ EA EA0 EAA EB EBA EC ED EE EF EGA EGB EGC EGD EH0 EHA EHA0 EHB EHC EHD EI EJ EK EL EM EN EO EP EQ ER ERB0 ES0 EW0 EX EX0 EY2 EZ FWA FWB HA1 HA2 IBC IC IEA IEB IEC IEE IFA IFAA IFAB IFAC IFAD IFAE IFAF IFB IQ IR IS IT IWD IWE IYB IYC NJA NJB OA OB OD0 ODD0 OF OG OH OHA OHB OI OIA OIB',
 'Check': 'FF0 FF1 FF2 FFA FFB FLR FLS FN FNB FNC FND FNE FNF FNG FNH FNI FSA0 FTA0 HC HCB0 HCC0 HCC1 HH HK0 IBS1 IBS2 IBS3 IBS4 MA70 QAA QAB QAC QAD QAE QAF',
 'Card': 'FP HI KBD KBE KBF LAA LAB LBA LC LDA LDB LEA LEB LEC LFB LGA LGB LIC LL* LM LN LO LPA LSP M0* M1* M2* MA MA0 MA80 MA9? MBA MBB MBC MCA MCB MCC MCD MCE MDA MDB MEA MEBA MEBB MEC MFB MFC MGA MGB MI MO',
 'Hold': 'ACA AMA FOB FR FS FT KA KAA KAB KAC KAD KAE KAF KAG KB0 KBA KBB KBC KC KDA KDB KF KG KH KI PAB PABM',
 'Transfer': 'BA BAA BB BC BD BE BF BG BH BI BJ BK BK0 BK1 BL2 BL3 CA CB CC CD FO0 FOA HJ0 IP KO KP',
 'Info': 'AA AA0 AAC ACB ADA ADB ADC AKA AKB AKC AMB ANA ANB ANC FAA FAB FG0 FQA FX0 FXA FXX0 HA0 HD HE IA0 IBD IG IH IJ IZ IZB IZZ JA JC JCA JZ JZA KE KEA KEAN KEB KEN KF0 KJ KK KL KM KN KQ KR0 KSB NB NE NF NG OD OE PAC PB PC RH RO',
}
path = sys.argv[1]
rows = [(r['code'], r['official_description']) for r in csv.DictReader(open(path))]
out, problems = [], []
for code, text in rows:
    hits = [g for g, names in GROUPS.items() if any(fnmatch.fnmatchcase(code, n) for n in names.split())]
    if len(hits) != 1: problems.append((code, text, hits))
    else: out.append((code, hits[0], text))
unused = [n for names in GROUPS.values() for n in names.split() if not any(fnmatch.fnmatchcase(c, n) for c, _ in rows)]
if problems or unused: sys.exit(f'unassigned or double: {problems}\nno such code: {unused}')
with open(path, 'w', newline='') as f:
    w = csv.writer(f); w.writerow(['code', 'category', 'official_description']); w.writerows(out)
print(len(out), {g: sum(1 for o in out if o[1] == g) for g in GROUPS})
