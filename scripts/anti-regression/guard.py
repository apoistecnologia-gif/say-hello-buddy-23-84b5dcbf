#!/usr/bin/env python3
"""APOIS: offline review gates. No build, deployment, credentials or network."""
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

def require(ok, message):
    if not ok:
        raise ValueError(message)

def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()

def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))

def baseline_check(data, repo, branch, sha, candidate=False):
    require(data.get("schema") == 1 and repo in data["repos"], "BASELINE_MISSING_REPO")
    require(not data.get("mirror_only"), "USE_CANONICAL_BASELINE_FROM_BUILD_CENTER")
    pin = data["repos"][repo]
    require(re.fullmatch(r"[a-f0-9]{40}", pin["sha"]), "BASELINE_BAD_SHA")
    require(sha == pin["sha"], f"SHA_DIVERGENTE esperado={pin['sha']} atual={sha}")
    require(branch == pin["branch"] or (candidate and re.fullmatch(r"(?:codex|hml|qa)/[A-Za-z0-9._/-]+", branch)),
            f"BRANCH_DIVERGENTE esperado={pin['branch']} atual={branch}")

MAP = re.compile(r"(^|[/_.-])(dispatch-lab|nordeste|map|maps|mapa|cartography|cartografia|autocomplete|geocode|geocoding|places|search|busca|address|endereco|destino)(?=$|[/_.-]|[A-Z])", re.I)
PROTECTED = {
    "entregas": re.compile(r"entregas|entregador|courier|delivery", re.I),
    "financeiro": re.compile(r"(^|[/_.-])(pay|payment|payments|pagamento|pagamentos|pix|wallet|carteira|billing|finance|mensalidade|subscription|fare|pricing)(?=$|[/_.-]|[A-Z0-9])", re.I),
    "identidade/nativo": re.compile(r"androidmanifest\.xml|google-services\.json|versioncode|(^|[/_.-])(auth|oauth|login|firebase|signing|keystore)(?=$|[/_.-]|[A-Z])|(?:^|/)build\.gradle(?:\.kts)?$|capacitor[^/]*config|source-lock\.json|\.jks$|\.keystore$", re.I),
    "corrida": re.compile(r"(request-ride|dispatch-ride|driver-(accept|finish|cancel|reject)|ride[-_]lifecycle|ride[-_]request|ride[-_]state|ride[-_]payment)", re.I),
}
CODE = re.compile(r"\.(?:[cm]?[jt]sx?|ts|py|sql|go|java|kt|sh)$", re.I)
HOT = re.compile(r"(^|/)(src|supabase/functions|functions|dispatch-lab|gateway|api|routes|server|edge)(/|$)", re.I)
LEGACY_HOST = "vqtucstyduxrqjgyigfk" + ".supabase.co"
def operational(path):
    return path != "CURRENT_BASELINE.json" and bool(CODE.search(path) or path.endswith((".json", ".yml", ".yaml", ".html"))) and not re.search(r"(^|/)(tests?|fixtures?|docs?|anti-regression)(/|$)|(?:\.test|\.spec)\.", path, re.I)

def scope_issues(paths, labels=()):
    issues = []
    if not any(MAP.search(p) and operational(p) for p in paths):
        return issues
    approved = "apois-scope-approved" in labels
    for path in paths:
        for kind, matcher in PROTECTED.items():
            if matcher.search(path) and not approved:
                issues.append(f"{kind}: {path}")
    return issues

def additions(diff):
    """Track only changed lines, including when a call spans several lines."""
    path = None
    line = 0
    for entry in diff.splitlines():
        if entry.startswith("+++ "):
            path = entry[4:]
            if path == "/dev/null":
                path = None
            elif path.startswith("b/"):
                path = path[2:]
        elif entry.startswith("@@"):
            m = re.search(r"\+(\d+)(?:,\d+)? @@", entry)
            if m:
                line = int(m.group(1))
        elif entry.startswith("+") and path:
            yield path, line, entry[1:]
            line += 1
        elif entry.startswith(" "):
            line += 1

def hygiene_issues(diff, read):
    findings = []
    cache = {}
    for path, line, code in additions(diff):
        if not operational(path):
            continue
        if LEGACY_HOST in code.lower():
            findings.append(f"{path}:{line}: host desativado")
        if not CODE.search(path) or not HOT.search(path):
            continue
        if code.lstrip().startswith(("//", "#", "/*", "*")):
            continue
        if path not in cache:
            cache[path] = read(path).splitlines()
        lines = cache[path]
        if not (0 < line <= len(lines)):
            continue
        # Conservative bounded checks: do not grandfather a changed unsafe call.
        # A timeout wrapper with a distinct name is not a raw fetch() call.
        context = "\n".join(lines[max(0, line-5): min(len(lines), line+4)])
        if re.search(r"\.select\s*\(\s*['\"]\*['\"]", code) or (
            ".select" in code and re.search(r"\.select\s*\(\s*['\"]\*['\"]", context)):
            findings.append(f"{path}:{line}: select('*') novo; selecionar colunas")
        if re.search(r"access-control-allow-origin['\"]?\s*[:,]\s*['\"]\*['\"]", context, re.I) and (
            "access-control-allow-origin" in code.lower() or re.search(r"['\"]\*['\"]",code)):
            findings.append(f"{path}:{line}: CORS wildcard novo")
        if re.search(r"\bfetch\s*\(", code):
            # Only allow an explicit bounded signal in THIS call (not nearby unrelated fetches).
            start = re.search(r"\bfetch\s*\(", code).start()
            rest = "\n".join([code[start:], *lines[line:min(len(lines),line+20)]])
            depth = 0
            end = None
            quote = None
            escape = False
            for i, char in enumerate(rest):
                if quote:
                    if escape: escape = False
                    elif char == "\\": escape = True
                    elif char == quote: quote = None
                elif char in "'\""+chr(96): quote = char
                elif char == "(": depth += 1
                elif char == ")":
                    depth -= 1
                    if depth == 0:
                        end = i+1
                        break
            call = rest[:end] if end else ""
            if not re.search(r"\bsignal\s*:\s*AbortSignal\.timeout\s*\(", call):
                findings.append(f"{path}:{line}: fetch novo sem AbortSignal.timeout; usar helper revisado")
    return sorted(set(findings))

def validate_bundle(data, role, folder, receipt):
    rule = data["locked_rules"]
    pin = data["composition"][role]
    require(receipt["recipe_sha"] == pin["recipe_sha"], f"{role}: receita divergente")
    require(receipt["source_sha"] == pin["source_sha"], f"{role}: fonte divergente")
    require(receipt["package"] == pin["hml_package"], f"{role}: pacote HML incorreto")
    require(receipt["project"] == rule["hml_project"], f"{role}: projeto HML incorreto")
    require(receipt["auth_origin"] == rule["hml_auth_origin"], f"{role}: emissor HML incorreto")
    require(type(receipt["qaVersionCode"]) is int and receipt["qaVersionCode"] >= pin["qaVersionCode"],
            f"{role}: qaVersionCode regressivo em relação ao source-lock (não é versionCode Android)")
    require(type(receipt["android_version_code"]) is int and receipt["android_version_code"] >= 1,
            f"{role}: versionCode HML inválido")
    folder = Path(folder)
    require(folder.is_dir() and not folder.is_symlink(), f"{role}: bundle inexistente")
    js = []
    all_text = []
    for p in folder.rglob("*"):
        require(not p.is_symlink(), f"{role}: symlink no bundle")
        if p.is_file() and p.suffix.lower() in (".js",".mjs",".html",".json",".css"):
            t = p.read_text(encoding="utf-8")
            all_text.append(t)
            if p.suffix.lower() in (".js",".mjs"): js.append(t)
    require(js, f"{role}: bundle JS ausente")
    executable = "\n".join(js)
    text = "\n".join(all_text)
    for marker in pin["ui_marker"]:
        require(re.search(r"['\"]"+re.escape(marker)+r"['\"]\s*:", executable)
                or re.search(r"\b"+re.escape(marker)+r"\s*=", executable),
                f"{role}: marcador executável ausente {marker}")
    for retired in pin["forbidden_ui"]:
        require(retired.casefold() not in executable.casefold(), f"{role}: UI descontinuada {retired}")
    require(rule["hml_auth_origin"] in text, f"{role}: host HML ausente")
    require(not re.search(r"[a-z0-9-]+\.supabase\.co|maps\.googleapis\.com|movvi-4d041", text, re.I),
            f"{role}: host/projeto externo incompatível no bundle")
    require(rule["forbidden_host"] not in text, f"{role}: host proibido")

def full_gate(data):
    require(data["hml_release_status"] == "approved", "EMISSAO_BLOQUEADA: BHO1242 reprovada; recompor e homologar")
    required = data["full_gate"]["required"]
    evidence = data["full_gate"]["evidence"]
    require(isinstance(evidence,dict), "GATE_SEM_EVIDENCIA")
    for key in required:
        item = evidence.get(key, {})
        require(item.get("status") == "passed" and re.fullmatch(r"[a-f0-9]{40}",item.get("sha",""))
                and item.get("url","").startswith("https://github.com/"), f"EVIDENCIA_AUSENTE:{key}")

def main():
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="command",required=True)
    b = sub.add_parser("baseline"); b.add_argument("--baseline",required=True); b.add_argument("--repo",required=True); b.add_argument("--candidate",action="store_true")
    d = sub.add_parser("diff"); d.add_argument("--base",required=True); d.add_argument("--head",required=True); d.add_argument("--event")
    v = sub.add_parser("bundle"); v.add_argument("--baseline",required=True); v.add_argument("--passenger",required=True); v.add_argument("--driver",required=True); v.add_argument("--receipt",required=True)
    r = sub.add_parser("release"); r.add_argument("--baseline",required=True)
    a = p.parse_args()
    if a.command == "baseline":
        baseline_check(read_json(a.baseline),a.repo,git("branch","--show-current"),git("rev-parse","HEAD"),a.candidate)
    elif a.command == "diff":
        for sha in (a.base,a.head): require(re.fullmatch(r"[a-f0-9]{40}",sha),"BAD_DIFF_SHA")
        files = subprocess.check_output(["git","diff","--name-only","--no-renames","-z",a.base+"..."+a.head],text=True).split("\0")
        paths = [f for f in files if f]
        event = read_json(a.event) if a.event else {}
        labels = [x["name"] for x in event.get("pull_request",{}).get("labels",[])]
        diff = subprocess.check_output(["git","-c","core.quotePath=false","diff","--no-renames","--unified=0",a.base+"..."+a.head],text=True)
        issues = scope_issues(paths,labels)+hygiene_issues(diff,lambda path:subprocess.check_output(["git","show",a.head+":"+path],text=True))
        require(not issues,"\n".join(issues))
    elif a.command == "bundle":
        data = read_json(a.baseline); receipt = read_json(a.receipt)
        validate_bundle(data,"passenger",a.passenger,receipt["passenger"])
        validate_bundle(data,"driver",a.driver,receipt["driver"])
    else:
        full_gate(read_json(a.baseline))
    print("APOIS_GUARD_OK",a.command)
if __name__ == "__main__":
    try:
        main()
    except (ValueError,KeyError,OSError,subprocess.CalledProcessError) as exc:
        print("APOIS_GUARD_BLOCKED:",exc,file=sys.stderr)
        sys.exit(1)
