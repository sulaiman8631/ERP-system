# Ledger Next (C# / .NET 10)

محاسبة ومخزون وطلبيات وتوزيع. الواجهة عربية، والبيانات في ملف SQLite واحد: `data/company.db`.

| المشروع | العمل |
| --- | --- |
| `src/LedgerNext.Core` | الحسابات والمخزون والفواتير وقواعدها، بلا شاشات |
| `src/LedgerNext.Web` | الشاشات (`public/`) والخادم الذي يقدّمها، وخادم أجهزة المندوبين |
| `src/LedgerNext.Server` | التشغيل على خادم أو كخدمة ويندوز |
| `src/LedgerNext.Desktop` | نافذة ويندوز (WebView2) |

## طرق التشغيل

- **جهاز واحد أو جهاز رئيسي:** شغّل `LedgerNext.Desktop.exe`، واختر الطريقة عند أول فتح.
- **جهاز تابع:** نفس الملف، واختر «جهاز تابع» واكتب عنوان الجهاز الرئيسي.
- **خادم ويندوز:** `powershell -ExecutionPolicy Bypass -File service-install.ps1` من موجه أوامر المدير. يفتح البرنامج من أي متصفح.
- **عبر الإنترنت:** استعمل https دائمًا. إما شهادة: `--cert site.pfx --hosts erp.example.com`، وإما خلف IIS أو خادم وسيط: `service-install.ps1 -LocalOnly`، ثم `"proxy": true` و`"hosts": ["erp.example.com"]` في `ledger.json`. على الخادم الوسيط أن يمرر `X-Forwarded-For` و`X-Forwarded-Proto` وأن يحافظ على اسم المضيف (في IIS: ARR مع `preserveHostHeader`).

كل الخيارات: `LedgerNext.Server --help`. يمكن حفظها في `ledger.json` بجانب البرنامج.

## دون اتصال

عند انقطاع الخادم يستمر المتصفح أو النافذة في البحث وتسجيل الفواتير والطلبيات والسندات وطباعتها. تُحفظ على الجهاز وتُرسل عند عودة الاتصال، ولكل مستند مفتاح يمنع حفظه مرتين. التقارير تظهر من آخر نسخة شوهدت.

إعادة فتح الصفحة والخادم متوقف تحتاج https أو `localhost` أو نافذة ويندوز؛ هذا شرط المتصفحات. لا يعمل ذلك في متصفح عادي على عنوان `http://192.168…`.

## البناء والاختبار

```
powershell -ExecutionPolicy Bypass -File publish.ps1                    # dist\LedgerNext جاهز للنسخ
dotnet build tests/Bridge && node --test "tests/ts/test/*.ts"
node tests/compare.mjs <ledger-next> <company.db> <LedgerNext.Server.exe> <work>
node tests/tablet.mjs  <company.db> <LedgerNext.Server.exe> <work>
node tests/costs.mjs   <company.db> <LedgerNext.Server.exe> <work>
```

الاختبارات تعمل على نسخة من ملف الشركة ولا تكتب فيه. لا ترفع `data/` أو `backups/` أو `screens/` إلى أي مستودع.
