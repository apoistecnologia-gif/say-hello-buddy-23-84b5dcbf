import copy
import json
import tempfile
import unittest
from pathlib import Path
from guard import baseline_check, scope_issues, hygiene_issues, validate_bundle, full_gate

ROOT = Path(__file__).resolve().parents[2]
DATA = json.loads((ROOT / "CURRENT_BASELINE.json").read_text())

class GuardTests(unittest.TestCase):
    def test_rejected_baseline(self):
        data = copy.deepcopy(DATA); data.pop("mirror_only",None)
        repo = next(iter(data["repos"])); pin = data["repos"][repo]
        baseline_check(data,repo,pin["branch"],pin["sha"])
        with self.assertRaisesRegex(ValueError,"SHA_DIVERGENTE"): baseline_check(data,repo,pin["branch"],"0"*40)
        with self.assertRaisesRegex(ValueError,"BRANCH_DIVERGENTE"): baseline_check(data,repo,"obsolete",pin["sha"])
        baseline_check(data,repo,"codex/candidate",pin["sha"],True)

    def test_scope(self):
        for f in ["src/routes/login.tsx","android/app/src/main/AndroidManifest.xml","src/pay/payment.ts","apois-entregas/src/x.ts","supabase/functions/request-ride/index.ts","android/app/google-services.json"]:
            self.assertTrue(scope_issues(["src/components/Map.tsx",f]),f)
        self.assertFalse(scope_issues(["src/components/Map.tsx","src/components/AddressAutocomplete.tsx"]))
        self.assertFalse(scope_issues(["src/components/Map.tsx","src/routes/login.tsx"],["apois-scope-approved"]))
        self.assertFalse(scope_issues(["src/routes/login.tsx"]))

    def test_policy_declares_forbidden_host_without_triggering_scan(self):
        code=json.dumps(DATA)
        self.assertFalse(hygiene_issues("+++ b/CURRENT_BASELINE.json\n@@ -0,0 +1 @@\n+"+code,lambda _:code))
        self.assertEqual(DATA["locked_rules"]["payment_active"],"dinheiro")
        self.assertEqual(DATA["locked_rules"]["active_ufs"],["PE"])
        self.assertEqual(DATA["locked_rules"]["categories"],["carros","motos","envios"])

    def test_new_only(self):
        s="const old = db.select('*');\nconst ok=1;\nconst broken = fetch(url);\n"
        diff="+++ b/src/api.ts\n@@ -1,2 +1,3 @@\n+const broken = fetch(url);\n"
        # Correct changed-line location from a real zero-context diff.
        diff="+++ b/src/api.ts\n@@ -2,0 +3,1 @@\n+const broken = fetch(url);\n"
        findings=hygiene_issues(diff,lambda _:s)
        self.assertEqual(len(findings),1)
        for code in ["const x=db.select('*');","const h={'Access-Control-Allow-Origin':'*'};","const r=fetch(url);","const url='https://"+DATA["locked_rules"]["forbidden_host"]+"';"]:
            self.assertTrue(hygiene_issues("+++ b/src/api.ts\n@@ -0,0 +1 @@\n+"+code,lambda _:code),code)
        code="const r=fetch(url,{signal:AbortSignal.timeout(5000)});"
        self.assertFalse(hygiene_issues("+++ b/src/api.ts\n@@ -0,0 +1 @@\n+"+code,lambda _:code))

    def test_bundle_fail_closed(self):
        for role,pin in DATA["composition"].items():
            rule=DATA["locked_rules"]
            receipt=dict(recipe_sha=pin["recipe_sha"],source_sha=pin["source_sha"],package=pin["hml_package"],project=rule["hml_project"],auth_origin=rule["hml_auth_origin"],qaVersionCode=pin["qaVersionCode"],android_version_code=1)
            with tempfile.TemporaryDirectory() as folder:
                f=Path(folder)/"app.js"
                f.write_text("const old='legacy';",encoding="utf-8")
                with self.assertRaisesRegex(ValueError,"marcador"): validate_bundle(DATA,role,folder,receipt)
                js="const props={"+",".join(json.dumps(m)+":true" for m in pin["ui_marker"])+"}; const origin="+json.dumps(rule["hml_auth_origin"])+";"
                f.write_text(js,encoding="utf-8")
                validate_bundle(DATA,role,folder,receipt)
                for bad in [dict(receipt,qaVersionCode=0),dict(receipt,project="wrong"),dict(receipt,recipe_sha="0"*40)]:
                    with self.assertRaises(ValueError): validate_bundle(DATA,role,folder,bad)
                f.write_text(js+"const host="+json.dumps(rule["forbidden_host"])+";",encoding="utf-8")
                with self.assertRaises(ValueError): validate_bundle(DATA,role,folder,receipt)

    def test_release_not_approved(self):
        candidate=copy.deepcopy(DATA)
        candidate["hml_release_status"]="blocked_pending_recomposition_and_physical_validation"
        with self.assertRaisesRegex(ValueError,"EMISSAO_BLOQUEADA"): full_gate(candidate)
        candidate["hml_release_status"]="approved"
        candidate["full_gate"]["evidence"]=None
        with self.assertRaisesRegex(ValueError,"GATE_SEM_EVIDENCIA"): full_gate(candidate)

if __name__=="__main__": unittest.main()
