# Makes Word (.docx) and PDF copies of the user guides in docs/user-guide, for sharing with staff.
# Needs Node.js and Microsoft Word on this PC. Run it again whenever the Markdown guides change:
#
#   powershell -ExecutionPolicy Bypass -File scripts/build-user-guide.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$guides = Join-Path $root 'docs/user-guide'
$work = Join-Path ([IO.Path]::GetTempPath()) 'ims-user-guide'
New-Item -ItemType Directory -Force $work | Out-Null

# Markdown file, output name, heading level that starts a new page (0: none).
$documents = @(
    @{ Source = 'app-guide.md'; Name = 'Application-Guide'; Title = 'Application Guide'; BreakLevel = 2 },
    @{ Source = 'user-manual.md'; Name = 'User-Manual'; Title = 'User Manual'; BreakLevel = 1 },
    @{ Source = 'project-story.md'; Name = 'About-This-Project'; Title = 'About This Project'; BreakLevel = 0 }
)

$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
try {
    foreach ($doc in $documents) {
        $html = Join-Path $work "$($doc.Name).html"
        & node (Join-Path $PSScriptRoot 'user-guide/md-to-html.mjs') (Join-Path $guides $doc.Source) $html $doc.BreakLevel
        if ($LASTEXITCODE -ne 0) { throw "Converting $($doc.Source) failed." }

        $document = $word.Documents.Open($html, $false, $false)
        try {
            $word.ActiveWindow.View.Type = 3   # print layout
            foreach ($section in $document.Sections) {
                $setup = $section.PageSetup
                $setup.PaperSize = 7             # A4
                $setup.TopMargin = $word.CentimetersToPoints(2)
                $setup.BottomMargin = $word.CentimetersToPoints(2)
                $setup.LeftMargin = $word.CentimetersToPoints(1.8)
                $setup.RightMargin = $word.CentimetersToPoints(1.8)

                $header = $section.Headers.Item(1).Range
                $header.Text = "Smart Inventory Management System · $($doc.Title)"
                $header.Font.Name = 'Calibri'
                $header.Font.Size = 9
                $header.Font.Color = 8421504     # grey
                $header.ParagraphFormat.Alignment = 2

                # Footer: "Page n of N", centred.
                $footer = $section.Footers.Item(1).Range
                $footer.Text = ''
                $footer.InsertAfter('Page ')
                $footer.Collapse(0)
                $document.Fields.Add($footer, 33) | Out-Null     # PAGE
                $footer = $section.Footers.Item(1).Range
                $footer.InsertAfter(' of ')
                $footer.Collapse(0)
                $document.Fields.Add($footer, 26) | Out-Null     # NUMPAGES
                $footerAll = $section.Footers.Item(1).Range
                $footerAll.Font.Name = 'Calibri'
                $footerAll.Font.Size = 9
                $footerAll.Font.Color = 8421504
                $footerAll.ParagraphFormat.Alignment = 1
            }
            $document.Fields.Update() | Out-Null

            $docx = Join-Path $guides "$($doc.Name).docx"
            $pdf = Join-Path $guides "$($doc.Name).pdf"
            $document.SaveAs2([string]$docx, 16)                   # Word document
            $document.SaveAs2([string]$pdf, 17)                    # PDF
            Write-Host "Made $($doc.Name).docx and $($doc.Name).pdf"
        }
        finally {
            $document.Close(0)
        }
    }
}
finally {
    $word.Quit()
    [void][Runtime.InteropServices.Marshal]::ReleaseComObject($word)
}
