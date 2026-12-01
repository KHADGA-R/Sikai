import { computed, Injectable, signal } from '@angular/core';
import { workflowNepali } from './workflow-nepali';

const pageLabels = {
  "Rooted in Nepal.": "नेपालमा जरा गाडेको।",
  "Open to the": "संसारका लागि",
  "World.": "खुला।",
  "A world of culture, creativity, and possibility. Explore new skills, learn from passionate teachers, and carry your learning wherever life takes you.": "संस्कृति, सिर्जनशीलता र सम्भावनाको संसार। नयाँ सीप खोज्नुहोस्, उत्साही शिक्षकहरूबाट सिक्नुहोस् र जहाँ गए पनि आफ्नो सिकाइलाई साथमा लैजानुहोस्।",
  "Explore Courses": "पाठ्यक्रमहरू हेर्नुहोस्",
  "Become an Instructor": "प्रशिक्षक बन्नुहोस्",
  "Live & On-demand": "प्रत्यक्ष र आफूलाई अनुकूल समयमा",
  "Expert Instructors": "विशेषज्ञ प्रशिक्षकहरू",
  "Learner Community": "सिकारुहरूको समुदाय",
  "A learner enjoying an online class from her home in Nepal": "नेपालमा आफ्नो घरबाट अनलाइन कक्षामा रमाउँदै गरेकी एक सिकारु",
  "Nepal's mountain and cultural heritage": "नेपालको हिमाली तथा सांस्कृतिक सम्पदा",
  "From Nepal, with possibility.": "नेपालबाट, नयाँ सम्भावनासहित।",
  "Creative Skills": "सिर्जनात्मक सीप",
  "Tech & Career": "प्रविधि र करियर",
  "Nepali Culture": "नेपाली संस्कृति",
  "Languages": "भाषाहरू",
  "Learn from Experts": "विशेषज्ञहरूबाट सिक्नुहोस्",
  "Passionate teachers & mentors": "उत्साही शिक्षक र मार्गदर्शकहरू",
  "Learn Anywhere": "जहाँबाट पनि सिक्नुहोस्",
  "At your pace, on any device": "कुनै पनि उपकरणमा आफ्नै गतिमा",
  "Build Your Skills": "आफ्ना सीप विकास गर्नुहोस्",
  "Turn curiosity into confidence": "जिज्ञासालाई आत्मविश्वासमा बदल्नुहोस्",
  "Global Perspective": "विश्वव्यापी दृष्टिकोण",
  "Rooted in Nepal, connected worldwide": "नेपालमा जरा गाडेको, संसारसँग जोडिएको",
  "A LITTLE CURIOSITY GOES A LONG WAY": "थोरै जिज्ञासाले धेरै टाढा पुर्‍याउँछ",
  "Explore Learning Categories": "सिकाइका विधाहरू हेर्नुहोस्",
  "Explore courses": "पाठ्यक्रमहरू हेर्नुहोस्",
  "Find your next interest. Explore all courses": "नयाँ रुचि पत्ता लगाउनुहोस्। सबै पाठ्यक्रम हेर्नुहोस्",
  "A LITTLE SUPPORT FOR EVERY SCHOOL YEAR": "हरेक कक्षाका लागि सहयोग",
  "Explore by Grade": "कक्षाअनुसार हेर्नुहोस्",
  "Find academic courses for your child's school year, from maths foundations to exam preparation.": "गणितका आधारभूत पाठदेखि परीक्षा तयारीसम्म, आफ्नो बालबालिकाको कक्षाअनुसार शैक्षिक पाठ्यक्रम खोज्नुहोस्।",
  "All academic courses": "सबै शैक्षिक पाठ्यक्रम",
  "Grade": "कक्षा",
  "Choose a grade to see available academic courses. Courses without a grade appear under All academic courses.": "उपलब्ध शैक्षिक पाठ्यक्रम हेर्न कक्षा छान्नुहोस्। कक्षा नतोकिएका पाठ्यक्रम सबै शैक्षिक पाठ्यक्रमअन्तर्गत देखिन्छन्।",
  "KEEP YOUR CURIOSITY ALIVE": "जिज्ञासालाई जीवित राख्नुहोस्",
  "Discover Courses": "पाठ्यक्रमहरू खोज्नुहोस्",
  "Discover your next skill. Make it part of your story.": "आफ्नो अर्को सीप खोज्नुहोस् र त्यसलाई आफ्नो यात्राको हिस्सा बनाउनुहोस्।",
  "courses": "पाठ्यक्रम",
  "Filter category": "विधा छान्नुहोस्",
  "Filter subcategory": "उपविधा छान्नुहोस्",
  "Filter level": "स्तर छान्नुहोस्",
  "Filter price": "मूल्य छान्नुहोस्",
  "All categories": "सबै विधा",
  "All subcategories": "सबै उपविधा",
  "All levels": "सबै स्तर",
  "All prices": "सबै मूल्य",
  "Beginner": "प्रारम्भिक",
  "Intermediate": "मध्यम",
  "Advanced": "उन्नत",
  "Free": "निःशुल्क",
  "Paid": "सशुल्क",
  "Clear grade filter": "कक्षा छनोट हटाउनुहोस्",
  "Trending Courses": "चर्चित पाठ्यक्रमहरू",
  "Featured Courses": "विशेष पाठ्यक्रमहरू",
  "Upcoming Live Classes": "आउँदै गरेका प्रत्यक्ष कक्षाहरू",
  "View all live classes": "सबै प्रत्यक्ष कक्षा हेर्नुहोस्",
  "View class": "कक्षा हेर्नुहोस्",
  "No live class times are available right now.": "अहिले प्रत्यक्ष कक्षाको समय उपलब्ध छैन।",
  "All Courses": "सबै पाठ्यक्रम",
  "No matching courses": "मिल्ने पाठ्यक्रम भेटिएनन्",
  "Try all academic courses or clear the filters to explore other learning opportunities.": "सबै शैक्षिक पाठ्यक्रम हेर्नुहोस् वा अरू सिकाइका अवसर खोज्न छनोटहरू हटाउनुहोस्।",
  "Courses for this topic may not be available yet. Try another category or explore all courses.": "यस विषयका पाठ्यक्रम अझै उपलब्ध नहुन सक्छन्। अर्को विधा छान्नुहोस् वा सबै पाठ्यक्रम हेर्नुहोस्।",
  "Clear filters": "छनोटहरू हटाउनुहोस्",
  "Load more courses": "थप पाठ्यक्रम हेर्नुहोस्",
  "FOR TEACHERS, CREATORS & CULTURAL KEEPERS": "शिक्षक, सर्जक र संस्कृतिका संरक्षकहरूका लागि",
  "Share what you know. Inspire what comes next.": "आफ्नो ज्ञान बाँड्नुहोस्। अरूलाई प्रेरणा दिनुहोस्।",
  "Bring your knowledge to Sikai. Create courses, share stories, and help others grow.": "आफ्नो ज्ञान सिकाइमा ल्याउनुहोस्। पाठ्यक्रम बनाउनुहोस्, अनुभव सुनाउनुहोस् र अरूलाई अघि बढ्न मद्दत गर्नुहोस्।",
  "Footer navigation": "पृष्ठको तल्लो भागको नेभिगेसन",
  "Sikai home": "सिकाइको गृहपृष्ठ",
  "About Sikai": "सिकाइबारे",
  "About Us": "हाम्रो बारेमा",
  "Careers": "रोजगारी",
  "Contact Us": "सम्पर्क गर्नुहोस्",
  "Blog": "ब्लग",
  "Explore Sikai": "सिकाइमा खोज्नुहोस्",
  "Learning Categories": "सिकाइका विधाहरू",
  "Live Classes": "प्रत्यक्ष कक्षाहरू",
  "Community": "समुदाय",
  "Get the app": "एप डाउनलोड गर्नुहोस्",
  "Teach on Sikai": "सिकाइमा पढाउनुहोस्",
  "Instructor Dashboard": "प्रशिक्षक ड्यासबोर्ड",
  "Manage Courses": "पाठ्यक्रम व्यवस्थापन",
  "Account & Support": "खाता र सहयोग",
  "Help and Support": "सहायता र सहयोग",
  "My Learning": "मेरो सिकाइ",
  "Wishlist": "इच्छासूची",
  "Log in": "लग इन",
  "Create an Account": "खाता खोल्नुहोस्",
  "Rooted in Nepal. Open to the World.": "नेपालमा जरा गाडेको, संसारका लागि खुला।",
  "Learn Nepali": "नेपाली सिक्नुहोस्",
  "Music": "सङ्गीत",
  "Dance & Performing Arts": "नृत्य तथा प्रस्तुति कला",
  "SEE Preparation": "एसईई तयारी",
  "Arts & Crafts": "कला र हस्तकला",
  "Skills & Training": "सीप र तालिम",
  "Artificial Intelligence": "कृत्रिम बुद्धिमत्ता",
  "Culture & Heritage": "संस्कृति र सम्पदा",
  "Maths lessons & extra practice": "गणितका पाठ र थप अभ्यास",
  "Reading, writing & speaking": "पढाइ, लेखाइ र बोलाइ",
  "Instruments, vocals & rhythm": "वाद्ययन्त्र, गायन र ताल",
  "Dance, movement & expression": "नृत्य, चाल र अभिव्यक्ति",
  "Revision, practice & exam prep": "पुनरावृत्ति, अभ्यास र परीक्षा तयारी",
  "Drawing, painting & creativity": "चित्रकला, रङ र सिर्जनशीलता",
  "Practical skills for everyday life": "दैनिक जीवनका लागि व्यावहारिक सीप",
  "AI fundamentals, tools & applications": "कृत्रिम बुद्धिमत्ताका आधार, उपकरण र प्रयोग",
  "Primary": "प्राथमिक",
  "Lower Secondary": "निम्न माध्यमिक",
  "Secondary": "माध्यमिक",
  "Higher Secondary": "उच्च माध्यमिक",
  "Build strong foundations": "बलियो आधार तयार गर्नुहोस्",
  "Explore and grow": "खोज्नुहोस् र अघि बढ्नुहोस्",
  "Prepare for the next step": "अर्को चरणका लागि तयार हुनुहोस्",
  "Go further with confidence": "आत्मविश्वासका साथ अघि बढ्नुहोस्",
  "Remove from wishlist": "इच्छासूचीबाट हटाउनुहोस्",
  "Add to wishlist": "इच्छासूचीमा थप्नुहोस्",
  "View cart": "कार्ट हेर्नुहोस्",
  "Adding...": "थपिँदैछ...",
  "Add to cart": "कार्टमा थप्नुहोस्",
  "by": "प्रशिक्षक",
  "Retry": "पुनः प्रयास गर्नुहोस्",
  "Loading your courses...": "तपाईंका पाठ्यक्रम लोड हुँदैछन्...",
  "K–12 Maths": "कक्षा १–१२ को गणित",
  "Kâ€“12 Maths": "कक्षा १–१२ को गणित",
  "Festivals & Traditions": "चाडपर्व र परम्परा",
  "History": "इतिहास",
  "Religion & Philosophy": "धर्म र दर्शन",
  "Food & Cuisine": "खाना र पाककला",
  "Ethnic Communities": "जातीय समुदाय",
  "Cultural Heritage": "सांस्कृतिक सम्पदा",
  "Traditional Music": "परम्परागत सङ्गीत",
  "Folk Music": "लोक सङ्गीत",
  "Musical Instruments": "वाद्ययन्त्र",
  "Singing & Vocals": "गायन र स्वर",
  "Modern Music": "आधुनिक सङ्गीत",
  "Music Production": "सङ्गीत उत्पादन",
  "Traditional Dance": "परम्परागत नृत्य",
  "Folk Dance": "लोक नृत्य",
  "Classical Dance": "शास्त्रीय नृत्य",
  "Modern Dance": "आधुनिक नृत्य",
  "Choreography": "नृत्य संयोजन",
  "Theater & Acting": "रङ्गमञ्च र अभिनय",
  "Traditional Arts": "परम्परागत कला",
  "Painting & Drawing": "चित्रकला र रेखाचित्र",
  "Handicrafts": "हस्तकला",
  "Pottery & Sculpture": "माटाका भाँडा र मूर्तिकला",
  "Textile & Fashion": "वस्त्र र फेसन",
  "Digital Arts": "डिजिटल कला",
  "Nepali": "नेपाली",
  "Indigenous & Regional Languages": "आदिवासी र क्षेत्रीय भाषाहरू",
  "English": "अङ्ग्रेजी",
  "Foreign Languages": "विदेशी भाषाहरू",
  "Language for Kids": "बालबालिकाका लागि भाषा",
  "Translation & Literature": "अनुवाद र साहित्य",
  "Primary Maths": "प्राथमिक गणित",
  "Lower Secondary Maths": "निम्न माध्यमिक गणित",
  "Secondary Maths": "माध्यमिक गणित",
  "Higher Secondary Maths": "उच्च माध्यमिक गणित",
  "Mathematics": "गणित",
  "Science": "विज्ञान",
  "Social Studies": "सामाजिक अध्ययन",
  "Optional Mathematics": "ऐच्छिक गणित",
  "IT & Technology": "सूचना प्रविधि",
  "Business & Entrepreneurship": "व्यवसाय र उद्यमशीलता",
  "Digital Marketing": "डिजिटल बजारीकरण",
  "Career Development": "करियर विकास",
  "Vocational Training": "व्यावसायिक तालिम",
  "Showing all academic courses · {count} available": "सबै शैक्षिक पाठ्यक्रम · {count} उपलब्ध",
  "Showing Grade {grade} academic courses · {count} available": "कक्षा {grade} का शैक्षिक पाठ्यक्रम · {count} उपलब्ध",
  "No academic courses available yet": "अहिलेसम्म कुनै शैक्षिक पाठ्यक्रम उपलब्ध छैन",
  "No academic courses available for Grade {grade} yet": "कक्षा {grade} का लागि अहिलेसम्म कुनै शैक्षिक पाठ्यक्रम उपलब्ध छैन",
  "With {teacher} · {minutes} min": "प्रशिक्षक {teacher} · {minutes} मिनेट",
  "View class with {teacher} at {time}": "{time} मा {teacher} को कक्षा हेर्नुहोस्",
} satisfies Record<string, string>;

@Injectable({ providedIn: 'root' })
export class LanguageService {
  private readonly selection = signal<'en' | 'ne'>('en');
  private readonly explicit = signal(false);
  readonly hasPreference = this.explicit.asReadonly();
  readonly current = this.selection.asReadonly();
  readonly locale = computed(() => this.current() === 'ne' ? 'ne' : 'en-US');

  constructor() {
    try {
      const saved = localStorage.getItem('sikai.language');
      if (saved === 'en' || saved === 'ne') {
        this.selection.set(saved);
        this.explicit.set(true);
      }
    } catch { /* Storage is optional. */ }
    document.documentElement.lang = this.current();
  }

  set(language: 'en' | 'ne'): void {
    this.selection.set(language);
    this.explicit.set(true);
    document.documentElement.lang = language;
    try {
      localStorage.setItem('sikai.language', language);
    } catch { /* The current selection still applies. */ }
  }

  translate(text: string, values?: Record<string, string | number>): string {
    const label = this.current() === 'ne'
      ? (Object.hasOwn(workflowNepali, text) ? workflowNepali[text] :
        Object.hasOwn(pageLabels, text) ? pageLabels[text as keyof typeof pageLabels] : text)
      : text;
    return values ? label.replace(/\{(\w+)\}/g, (token, key: string) => String(values[key] ?? token)) : label;
  }
}
