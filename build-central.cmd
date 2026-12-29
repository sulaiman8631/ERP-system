@echo off
rem Builds public\central.js again after src\reports\centralHtml.ts is changed in the app.
set APP=E:\Projects\naqla\app
(echo export { centralHtml } from '%APP:\=/%/src/reports/centralHtml';& echo export { code128Modules } from '%APP:\=/%/src/reports/code128';) > "%TEMP%\central-entry.ts"
pushd %APP%
call npx rolldown "%TEMP%\central-entry.ts" --format esm --minify --file "%~dp0src\LedgerNext.Web\public\central.js"
popd
