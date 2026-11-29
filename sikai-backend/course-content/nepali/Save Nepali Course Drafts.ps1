$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Net.Http
$api = 'http://localhost:8080/api'
$courseId = '3'

function Read-InstructorLogin {
    $form = New-Object Windows.Forms.Form
    $form.Text = 'Sikai local instructor sign-in'
    $form.ClientSize = New-Object Drawing.Size(450, 225)
    $form.StartPosition = 'CenterScreen'
    $form.TopMost = $true
    $form.FormBorderStyle = 'FixedDialog'
    $form.MaximizeBox = $false
    $form.MinimizeBox = $false
    $caption = New-Object Windows.Forms.Label
    $caption.SetBounds(18, 15, 414, 34)
    $caption.Text = 'Sign in as an instructor to save three editable Nepali courses as drafts on localhost.'
    $form.Controls.Add($caption)
    $boxes = @()
    $labels = @('Instructor email', 'Password')
    for ($i = 0; $i -lt $labels.Count; $i++) {
        $label = New-Object Windows.Forms.Label
        $label.SetBounds(18, (56 + 55 * $i), 414, 20)
        $label.Text = $labels[$i]
        $box = New-Object Windows.Forms.TextBox
        $box.SetBounds(18, (76 + 55 * $i), 414, 23)
        $form.Controls.AddRange(@($label, $box))
        $boxes += $box
    }
    $boxes[1].UseSystemPasswordChar = $true
    $signIn = New-Object Windows.Forms.Button
    $signIn.SetBounds(250, 175, 85, 30)
    $signIn.Text = 'Sign in'
    $signIn.DialogResult = 'OK'
    $cancel = New-Object Windows.Forms.Button
    $cancel.SetBounds(345, 175, 85, 30)
    $cancel.Text = 'Cancel'
    $cancel.DialogResult = 'Cancel'
    $form.Controls.AddRange(@($signIn, $cancel))
    $form.AcceptButton = $signIn
    $form.CancelButton = $cancel
    try {
        if ($form.ShowDialog() -ne 'OK') { return }
        @{ email = $boxes[0].Text.Trim(); password = $boxes[1].Text }
    } finally { $boxes[1].Clear(); $form.Dispose() }
}

function Send-Json($method, $path, $data, $headers) {
    $body = [Text.Encoding]::UTF8.GetBytes(($data | ConvertTo-Json -Depth 30 -Compress))
    Invoke-RestMethod -Uri ($api + $path) -Method $method -Headers $headers -Body $body -ContentType 'application/json; charset=utf-8'
}

function Stage-Asset($filename, $mime) {
    $form = New-Object Net.Http.MultipartFormDataContent
    try {
        $part = New-Object Net.Http.StreamContent([IO.File]::OpenRead((Join-Path $PSScriptRoot $filename)))
        $part.Headers.ContentType = New-Object Net.Http.Headers.MediaTypeHeaderValue($mime)
        $form.Add($part, 'file', $filename)
        $reply = $client.PostAsync($api + '/instructor/workspaces/assets', $form).GetAwaiter().GetResult()
        try {
            $payload = $reply.Content.ReadAsStringAsync().GetAwaiter().GetResult()
            if (!$reply.IsSuccessStatusCode) { throw "Upload failed for $filename ($($reply.StatusCode)): $payload" }
            $payload | ConvertFrom-Json
        } finally { $reply.Dispose() }
    } finally { $form.Dispose() }
}

$plan = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'course-drafts.json') -Encoding UTF8 -Raw | ConvertFrom-Json
$session = $null
while (!$session) {
    $login = Read-InstructorLogin
    if (!$login) { Write-Output 'Sign-in canceled. The editable local guides are available.'; exit 2 }
    try { $session = Send-Json Post '/auth/login' $login @{} }
    catch {
        if (!$_.Exception.Response -or [int]$_.Exception.Response.StatusCode -ne 401) { throw }
        [Windows.Forms.MessageBox]::Show('Sign-in failed. Check the email and password and try again.', 'Sikai local instructor sign-in') | Out-Null
    } finally { $login.Clear() }
    if ($session -and $session.user.role -notin @('instructor', 'admin')) {
        $oldHeaders = @{ Authorization = "Bearer $($session.token)" }
        Invoke-RestMethod -Method Post -Uri ($api + '/auth/logout') -Headers $oldHeaders | Out-Null
        $session = $null
        [Windows.Forms.MessageBox]::Show('Sign in with an instructor account to save the drafts.', 'Sikai local instructor sign-in') | Out-Null
    }
}
$headers = @{ Authorization = "Bearer $($session.token)" }
$client = New-Object Net.Http.HttpClient
$client.DefaultRequestHeaders.Authorization = New-Object Net.Http.Headers.AuthenticationHeaderValue('Bearer', $session.token)
try {
    $existing = Invoke-RestMethod -Uri ($api + '/instructor/workspaces') -Headers $headers
    $courses = Invoke-RestMethod -Uri ($api + '/instructor/courses') -Headers $headers
    foreach ($course in $plan) {
        if (($existing | Where-Object { $_.course.id -eq $course.id -or $_.course.title -eq $course.title }) -or
            ($courses | Where-Object title -eq $course.title)) {
            Write-Output "Skipped existing course: $($course.title)"
            continue
        }
        $course | Add-Member -NotePropertyName ownerId -NotePropertyValue $session.user.id
        foreach ($module in $course.topics) {
            $resource = $module.lessons[0].resource
            $asset = Stage-Asset $resource 'application/pdf'
            foreach ($lesson in $module.lessons) {
                $lesson | Add-Member -NotePropertyName assetId -NotePropertyValue $asset.id
                $lesson.PSObject.Properties.Remove('resource')
            }
        }
        $draft = Send-Json Put "/instructor/workspaces/$($course.id)" @{ revision = 0; course = $course } $headers
        if ($draft.revision -ne 1) { throw "Failed to create $($course.title)" }
        Write-Output "Saved draft: $($course.title)"
    }
    $saved = Invoke-RestMethod -Uri ($api + '/instructor/workspaces') -Headers $headers
    foreach ($intended in $plan) {
        $course = ($saved | Where-Object { $_.course.id -eq $intended.id }).course
        if (!$course) { continue }
        $lessons = @($course.topics | ForEach-Object { $_.lessons })
        if ($course.topics.Count -ne 12 -or $lessons.Count -ne 96 -or @($lessons | Where-Object { !$_.assetId }).Count) {
            throw "Draft verification failed for $($course.title)"
        }
        Write-Output "Verified $($course.title): 12 editable modules and 96 lessons with workbooks."
    }
} finally {
    $client.Dispose()
    try { Invoke-RestMethod -Method Post -Uri ($api + '/auth/logout') -Headers $headers | Out-Null } catch {}
}
