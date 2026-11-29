# Nepali Language & Heritage

This package contains three editable course drafts for ages 5–7, 8–10, and 11–14. Each has 12 modules, 96 live lesson plans, and 12 monthly practice workbooks. The teacher guides are Markdown.

## Load the drafts into Sikai

Start the local Sikai backend on port 8080, then run this command from the repository root on Windows:

```powershell
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File "sikai-backend/course-content/nepali/Save Nepali Course Drafts.ps1"
```

Use your instructor account in the sign-in window. The importer uploads the workbooks and saves unpublished drafts under **My Courses**. It skips courses it finds by draft ID or title. Review the materials in the course editor before publishing.

## Edit and regenerate

`syllabus.json` contains the 48-week teaching sequence. The build script combines this sequence with age-specific class plans and writes the course drafts, teacher guides, and PDFs. With the frontend dependencies, Chrome, and a Devanagari font such as Nirmala UI installed, run:

```powershell
node sikai-backend/course-content/nepali/build-courses.cjs
```

Teacher review should cover language examples, age-level pacing, and assessment expectations. Separate slide decks and audio are outside this package.
