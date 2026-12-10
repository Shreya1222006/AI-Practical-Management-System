@echo off
setlocal
cd /d "%~dp0"

echo Starting AI Practical Management System...

where docker >nul 2>&1
if errorlevel 1 (
    echo ERROR: Docker was not found. Install and start Docker Desktop, then try again.
    goto :fail
)

where npm >nul 2>&1
if errorlevel 1 (
    echo ERROR: npm was not found. Install Node.js 20 or newer, then try again.
    goto :fail
)

if not exist ".env" (
    echo ERROR: .env was not found in the project root.
    echo Copy .env.example to .env, configure the required values, and try again.
    goto :fail
)

docker info >nul 2>&1
if errorlevel 1 (
    echo ERROR: Docker Desktop is not running. Start it, wait for it to be ready, and try again.
    goto :fail
)

if not exist "Frontend\node_modules\.bin\vite.cmd" (
    echo Installing frontend dependencies...
    call npm --prefix Frontend ci
    if errorlevel 1 goto :fail
)

echo Starting Redis and RabbitMQ...
docker compose up -d
if errorlevel 1 (
    echo ERROR: Docker Compose failed to start Redis and RabbitMQ. Review the messages above.
    goto :fail
)

echo Starting the frontend...
start "AI Practical Management System - Frontend" /D "%~dp0Frontend" cmd /k "npm run dev -- --host 0.0.0.0"
timeout /t 5 /nobreak >nul
start "" http://localhost:5173

echo.
echo Startup commands were sent successfully.
echo Frontend: http://localhost:5173
echo API gateway, after starting it locally: http://localhost:4000
echo Start backend services in separate terminals with npm --prefix services\^<service^> run dev.
echo Keep the frontend and backend terminals open while using the application.
echo To stop Redis and RabbitMQ, run: docker compose down
echo.
pause
exit /b 0

:fail
echo.
pause
exit /b 1
