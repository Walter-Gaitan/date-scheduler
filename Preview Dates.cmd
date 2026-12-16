@echo off
rem Preview next term's due dates (read-only in Blackboard). Needs the QA Chrome window open and signed in.
cd /d "%~dp0"
set /p WHAT=Section IDs (e.g. NC621.91.2027W.SD) or a term code (e.g. 2027S): 
echo %WHAT%| findstr /r /x "[0-9][0-9][0-9][0-9][WSFUwsfu]" >nul
if %errorlevel%==0 (node cli\redate.mjs --term %WHAT%) else (node cli\redate.mjs %WHAT%)
start "" "%~dp0out"
pause
