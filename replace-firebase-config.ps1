# Script pour remplacer les configurations Firebase hardcodées par des placeholders
# Usage: .\replace-firebase-config.ps1

$placeholder = @'
    // Configuration Firebase - A configurer via variables d'environnement ou fichier de config
    // NE COMMITEZ JAMAIS vos vraies cles API dans le code source
    var firebaseConfig = window.firebaseConfig || {
        apiKey: "VOTRE_API_KEY_FIREBASE",
        authDomain: "VOTRE_PROJECT_ID.firebaseapp.com",
        projectId: "VOTRE_PROJECT_ID",
        storageBucket: "VOTRE_PROJECT_ID.appspot.com",
        messagingSenderId: "VOTRE_MESSAGING_SENDER_ID",
        appId: "VOTRE_APP_ID",
        measurementId: "VOTRE_MEASUREMENT_ID"
    };
'@

$placeholderConst = @'
        // Configuration Firebase - A configurer via variables d'environnement ou fichier de config
        // NE COMMITEZ JAMAIS vos vraies cles API dans le code source
        const firebaseConfig = window.firebaseConfig || {
            apiKey: "VOTRE_API_KEY_FIREBASE",
            authDomain: "VOTRE_PROJECT_ID.firebaseapp.com",
            projectId: "VOTRE_PROJECT_ID",
            storageBucket: "VOTRE_PROJECT_ID.appspot.com",
            messagingSenderId: "VOTRE_MESSAGING_SENDER_ID",
            appId: "VOTRE_APP_ID",
            measurementId: "VOTRE_MEASUREMENT_ID"
        };
'@

# Dossiers a exclure
$excludeDirs = @('back', 'public', 'ckeditor', '__MACOSX', 'node_modules', '.git', 'functions')

# Obtenir tous les fichiers HTML
$htmlFiles = Get-ChildItem -Path . -Include *.html -Recurse | Where-Object {
    $excluded = $false
    foreach ($dir in $excludeDirs) {
        if ($_.FullName -like "*\$dir\*") {
            $excluded = $true
            break
        }
    }
    return -not $excluded
}

Write-Host "Traitement de $($htmlFiles.Count) fichiers HTML..."

foreach ($file in $htmlFiles) {
    try {
        $content = Get-Content $file.FullName -Raw -Encoding UTF8
        $originalContent = $content
        
        # Remplacer les configurations var avec apiKey AIzaSy
        if ($content -match '(?s)var\s+firebaseConfig\s*=\s*\{[^}]*apiKey:\s*"AIzaSy[^"]*"[^}]*\};') {
            $content = $content -replace '(?s)var\s+firebaseConfig\s*=\s*\{[^}]*apiKey:\s*"AIzaSy[^"]*"[^}]*\};', $placeholder
        }
        
        # Remplacer les configurations const avec apiKey AIzaSy
        if ($content -match '(?s)const\s+firebaseConfig\s*=\s*\{[^}]*apiKey:\s*"AIzaSy[^"]*"[^}]*\};') {
            $content = $content -replace '(?s)const\s+firebaseConfig\s*=\s*\{[^}]*apiKey:\s*"AIzaSy[^"]*"[^}]*\};', $placeholderConst
        }
        
        if ($content -ne $originalContent) {
            Set-Content -Path $file.FullName -Value $content -Encoding UTF8 -NoNewline
            Write-Host "Mis a jour: $($file.Name)"
        }
    } catch {
        Write-Host "Erreur avec $($file.FullName): $_"
    }
}

Write-Host "Termine!"
