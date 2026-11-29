package com.sikai;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.util.*;
import org.springframework.stereotype.Component;

import static org.springframework.http.HttpStatus.NOT_FOUND;

@Component
public class MathActivityLibrary {
    record Template(String id, int grade, String title, String instructions, int minutes,
                    AssignmentActivityController.Definition activity, String image, String topic, String objective) {
        Template(String id, int grade, String title, String instructions, int minutes,
                 AssignmentActivityController.Definition activity, String image) {
            this(id, grade, title, instructions, minutes, activity, image, "Extra practice", "");
        }
        Map<String,Object> record() {
            var row = new HashMap<String,Object>(Map.of("title", title, "instructions", instructions, "activity_published", true, "grade", grade));
            if (image != null) row.put("activity_image", image);
            return row;
        }
    }

    private static final List<Template> STARTER = List.of(
        picture("math-count", 0, "Count and Match", "Count the dots in each box, then place the matching number.",
            3, "Three boxes of counters: two dots, five dots, and eight dots, from left to right.",
            List.of("Box A", "Box B", "Box C"), List.of("2", "5", "8")),
        picture("math-make-ten", 1, "Make 10", "Count the empty spaces in each ten-frame. Place the number of counters needed to make 10.",
            3, "Three ten-frames with six, eight, and three filled spaces, from left to right.",
            List.of("Frame A", "Frame B", "Frame C"), List.of("4", "2", "7")),
        picture("math-place-value", 2, "Place-Value Detective", "Read each hundreds, tens, and ones model. Match it to the number it represents.",
            4, "Base-ten models showing 1 hundred 2 tens 3 ones, 2 hundreds 0 tens 4 ones, and 1 hundred 3 tens 2 ones.",
            List.of("Model A", "Model B", "Model C"), List.of("123", "204", "132")),
        picture("math-fraction-match", 3, "Fraction Match", "Read the shaded part of each shape. Place its fraction label.",
            4, "A circle with one of two parts shaded, a bar with three of four parts shaded, and a bar with one of three parts shaded.",
            List.of("Circle A", "Bar B", "Bar C"), List.of("1/2", "3/4", "1/3")),
        equivalents(),
        picture("math-decimal-line", 5, "Decimal Number Line", "The line goes from 0.4 to 0.7 by hundredths. Place each decimal at its marked point.",
            4, "A number line marked from 0.4 to 0.7 in steps of 0.01. Point A is at 0.50, B is six ticks after A, and C is at 0.60.",
            List.of("Point A", "Point B", "Point C"), List.of("0.50", "0.56", "0.60")),
        picture("math-integers", 6, "Integer Number Line", "Place each integer at its marked point. Then explain why −6 is less than −2.",
            3, "A number line with unit ticks from negative eight to six. From the left endpoint, A is two steps right, B is six, C is eight, and D is twelve.",
            List.of("Point A", "Point B", "Point C", "Point D"), List.of("−6", "−2", "0", "4")),
        text("math-ratios", 6, "Equivalent Ratios", "Sort each ratio into the group it simplifies to.", 4, "sort",
            List.of("Equivalent to 2:3", "Equivalent to 3:4"),
            List.of("4:6", "6:8", "6:9", "9:12", "10:15", "15:20"), 1, 2, 1, 2, 1, 2),
        text("math-proportions", 7, "Proportional or Not?", "Each card lists (input, output) pairs. Sort by whether output ÷ input is constant.", 5, "sort",
            List.of("Proportional", "Not proportional"),
            List.of("(1, 3), (2, 6), (3, 9)", "(1, 3), (2, 5), (3, 7)", "(2, 5), (4, 10), (6, 15)", "(2, 4), (4, 6), (6, 8)"), 1, 2, 1, 2),
        text("math-discounts", 7, "Percent Price Tags", "Match each discount to the final price after the discount.", 4, "match",
            List.of("25% off $40", "10% off $60", "40% off $75", "15% off $80"),
            List.of("$30", "$54", "$45", "$68"), 1, 2, 3, 4),
        picture("math-linear-graphs", 8, "Linear Graph Match", "Match each equation to the line with the same slope and y-intercept.",
            5, "Graph A rises through (0, 1) and (1, 3). B falls through (0, 2) and (2, 0). C rises through (0, −1) and (2, 0).",
            List.of("Graph A", "Graph B", "Graph C"), List.of("y = 2x + 1", "y = −x + 2", "y = ½x − 1")),
        picture("math-missing-side", 8, "Find the Missing Side", "Use the Pythagorean theorem to match each right triangle with its missing length.",
            5, "Triangle A has legs 3 and 4 and an unknown hypotenuse. B has a leg of 5 and hypotenuse 13. C has a leg of 8 and hypotenuse 17.",
            List.of("Triangle A", "Triangle B", "Triangle C"), List.of("5", "12", "15")),
        text("math-systems", 9, "Systems of Equations", "Sort the systems by how many points their two lines have in common.", 5, "sort",
            List.of("One solution", "No solutions", "Infinitely many solutions"),
            List.of("y = x + 1; y = −x + 3", "y = 2x + 1; y = 2x − 3", "y = x + 2; 2y = 2x + 4",
                "y = 3x; y = x − 4", "y = −x + 1; y = −x + 4", "x + y = 5; 2x + 2y = 10"), 1, 2, 3, 1, 2, 3),
        text("math-functions", 9, "Function or Not?", "Sort each description or set of pairs. A function gives exactly one output for each input.", 4, "sort",
            List.of("Function", "Not a function"),
            List.of("(1, 2), (2, 3), (3, 2)", "(1, 2), (1, 3), (2, 4)", "A horizontal line",
                "A vertical line", "(−1, 1), (0, 0), (1, 1)", "A circle centered at the origin"), 1, 2, 1, 2, 1, 2),
        picture("math-quadratic-graphs", 10, "Quadratic Graph Match", "Match each equation to the parabola with the same vertex and opening direction.",
            5, "Graph A opens up with vertex (1, −2). B opens down with vertex (−1, 2). C opens up with vertex (−2, 1).",
            List.of("Graph A", "Graph B", "Graph C"), List.of("y = (x − 1)² − 2", "y = −(x + 1)² + 2", "y = (x + 2)² + 1")),
        picture("math-trig-ratios", 10, "Choose the Trig Ratio", "For the marked angle, name the ratio of the first highlighted side to the second.",
            4, "Triangle A highlights the side opposite the marked angle, then the hypotenuse. B highlights adjacent, then hypotenuse. C highlights opposite, then adjacent.",
            List.of("Triangle A", "Triangle B", "Triangle C"), List.of("sin θ", "cos θ", "tan θ")),
        text("math-shapes", 0, "Name the Shapes", "Count the sides and match each shape to its name.", 3, "match",
            List.of("●", "▲", "■", "▭"),
            List.of("Circle", "Triangle", "Square", "Rectangle"), 1, 2, 3, 4),
        text("math-patterns", 0, "Finish the Pattern", "Match each repeating pattern to the next shape.", 3, "match",
            List.of("● ▲ ● ▲ ___", "■ ● ● ■ ● ● ___", "▲ ★ ■ ▲ ★ ■ ___", "★ ● ▲ ★ ● ▲ ___"),
            List.of("●", "■", "▲", "★"), 1, 2, 3, 4),
        text("math-compare-five", 0, "Which Group Has More?", "Sort each group by how its count compares with five.", 3, "sort",
            List.of("Fewer than 5", "Exactly 5", "More than 5"),
            List.of("● ●", "● ● ● ● ●", "● ● ● ● ● ● ●", "● ● ● ●", "● ● ● ● ● ●"), 1, 2, 3, 1, 3),
        text("math-add-objects", 0, "Join the Groups", "Count all the dots after the two groups join.", 3, "match",
            List.of("● + ●", "● ● + ●", "● ● ● + ●", "● ● ● + ● ●"),
            List.of("2", "3", "4", "5"), 1, 2, 3, 4),
        text("math-add-within-twenty", 1, "Addition to 20", "Match each addition sentence to its sum.", 3, "match",
            List.of("8 + 5", "9 + 7", "6 + 6", "7 + 10"),
            List.of("13", "16", "12", "17"), 1, 2, 3, 4),
        text("math-take-away", 1, "Take Away and Count Back", "Match each subtraction sentence to what remains.", 3, "match",
            List.of("12 − 7", "15 − 6", "14 − 8", "11 − 7"),
            List.of("5", "9", "6", "4"), 1, 2, 3, 4),
        text("math-tens-and-ones", 1, "Build a Two-Digit Number", "Match each group of tens and ones to the number it makes.", 3, "match",
            List.of("3 tens and 4 ones", "5 tens and 2 ones", "2 tens and 8 ones", "6 tens and 0 ones"),
            List.of("34", "52", "28", "60"), 1, 2, 3, 4),
        text("math-length-language", 1, "Compare Lengths", "Pair each comparison with the correct description.", 3, "match",
            List.of("A 3-cube pencil next to a 7-cube pen", "Two ribbons that each measure 8 cubes", "A 9-cube straw next to a 5-cube straw"),
            List.of("First object is shorter", "Both are the same length", "First object is longer"), 1, 2, 3),
        text("math-add-subtract", 2, "Add and Subtract Within 100", "Match each expression to its value. Explain where you regrouped.", 3, "match",
            List.of("36 + 27", "54 − 18", "47 + 28", "82 − 37"),
            List.of("63", "36", "75", "45"), 1, 2, 3, 4),
        text("math-time-of-day", 2, "Read the Clock Time", "Match each way of saying the time to a digital clock display.", 3, "match",
            List.of("Half past three", "Quarter past seven", "Quarter to nine", "Six o’clock"),
            List.of("3:30", "7:15", "8:45", "6:00"), 1, 2, 3, 4),
        text("math-measure-length", 2, "Measure and Compare", "Match each length question to its answer in centimeters.", 3, "match",
            List.of("A 17 cm ribbon and a 14 cm ribbon joined", "How much longer is 28 cm than 13 cm?", "A 40 cm ribbon with 18 cm cut off", "Two strips of 12 cm each joined"),
            List.of("31 cm", "15 cm", "22 cm", "24 cm"), 1, 2, 3, 4),
        text("math-survey-data", 2, "Read a Class Survey", "A survey shows apples 9, bananas 6, pears 4, oranges 7. Match each question to its answer.", 3, "match",
            List.of("How many picked pears?", "How many picked apples or bananas?", "How many more picked apples than oranges?", "How many students answered in all?"),
            List.of("4", "15", "2", "26"), 1, 2, 3, 4),
        text("math-multiplication-arrays", 3, "Array Builder", "Match each array description to its total number of counters.", 5, "match",
            List.of("3 rows of 6", "4 rows of 7", "5 rows of 6", "8 rows of 4"),
            List.of("18", "28", "30", "32"), 1, 2, 3, 4),
        text("math-fair-shares", 3, "Fair Shares", "Match each sharing problem to how many items each person gets.", 5, "match",
            List.of("24 stickers shared among 6 friends", "35 beads shared among 5 friends", "27 cards shared among 3 friends", "30 cubes shared among 5 friends"),
            List.of("4", "7", "9", "6"), 1, 2, 3, 4),
        text("math-area-tiles", 3, "Area with Unit Squares", "Match rectangles to their area. Each square measures one square unit.", 5, "match",
            List.of("3 rows and 4 columns", "5 rows and 5 columns", "6 rows and 3 columns", "2 rows and 8 columns"),
            List.of("12 square units", "25 square units", "18 square units", "16 square units"), 1, 2, 3, 4),
        text("math-round-nearest-ten", 3, "Round to the Nearest Ten", "Group each number by the nearest ten.", 5, "sort",
            List.of("Rounds to 40", "Rounds to 50", "Rounds to 60"),
            List.of("36", "45", "56", "43", "52", "64"), 1, 2, 3, 1, 2, 3),
        text("math-multi-digit-products", 4, "Multiply Bigger Numbers", "Match each multiplication expression to its product.", 5, "match",
            List.of("23 × 4", "36 × 5", "24 × 12", "54 × 16"),
            List.of("92", "180", "288", "864"), 1, 2, 3, 4),
        text("math-angle-classification", 4, "Angle Detective", "Sort each angle measure by its angle type.", 5, "sort",
            List.of("Acute", "Right", "Obtuse"),
            List.of("45°", "90°", "110°", "75°", "135°", "30°"), 1, 2, 3, 1, 3, 1),
        text("math-design-garden", 4, "Design a Garden", "Every garden has a perimeter of 24 m. Match each rectangular garden to its area.", 5, "match",
            List.of("2 m by 10 m", "3 m by 9 m", "4 m by 8 m", "5 m by 7 m"),
            List.of("20 m²", "27 m²", "32 m²", "35 m²"), 1, 2, 3, 4),
        text("math-same-denominator", 4, "Add and Subtract Fractions", "Match each expression to its simplest value.", 5, "match",
            List.of("1/8 + 2/8", "5/6 − 1/6", "2/5 + 1/5", "7/10 − 2/10"),
            List.of("3/8", "2/3", "3/5", "1/2"), 1, 2, 3, 4),
        text("math-fraction-operations", 5, "Fraction Operations", "Match each expression to its answer in simplest form.", 5, "match",
            List.of("1/2 + 1/3", "3/4 − 1/2", "2/3 × 3/5", "1/3 ÷ 2"),
            List.of("5/6", "1/4", "2/5", "1/6"), 1, 2, 3, 4),
        text("math-decimal-operations", 5, "Decimal Operations", "Match each decimal calculation to its result.", 5, "match",
            List.of("3.45 + 1.7", "8.20 − 2.63", "1.2 × 0.4", "6.3 ÷ 3"),
            List.of("5.15", "5.57", "0.48", "2.1"), 1, 2, 3, 4),
        text("math-coordinate-clues", 5, "Coordinate Clues", "Start at the origin. Match each move right and up to the ordered pair it reaches.", 5, "match",
            List.of("Right 2, up 5", "Right 4, up 1", "Right 0, up 3", "Right 6, up 2"),
            List.of("(2, 5)", "(4, 1)", "(0, 3)", "(6, 2)"), 1, 2, 3, 4),
        text("math-box-volume", 5, "Build a Box", "Match each rectangular prism to its volume.", 5, "match",
            List.of("2 cm × 3 cm × 4 cm", "5 cm × 2 cm × 3 cm", "4 cm × 4 cm × 4 cm", "6 cm × 3 cm × 2 cm"),
            List.of("24 cm³", "30 cm³", "64 cm³", "36 cm³"), 1, 2, 3, 4),
        text("math-unit-rate", 6, "Compare Unit Rates", "Match each situation to its rate for one unit.", 5, "match",
            List.of("$9 for 3 notebooks", "120 km in 2 hours", "42 pages in 6 minutes", "16 liters split into 4 containers"),
            List.of("$3 per notebook", "60 km per hour", "7 pages per minute", "4 liters per container"), 1, 2, 3, 4),
        text("math-one-step-equations", 6, "Balance an Equation", "Match each equation to the value of x that makes it true.", 5, "match",
            List.of("x + 9 = 17", "3x = 21", "x − 6 = 9", "x ÷ 4 = 6"),
            List.of("8", "7", "15", "24"), 1, 2, 3, 4),
        text("math-mean-median-range", 6, "Summarize a Data Set", "For the data set 3, 4, 4, 7, 12, match the measure to its value.", 5, "match",
            List.of("Mean", "Median", "Range", "Number of observations"),
            List.of("6", "4", "9", "5"), 1, 2, 3, 4),
        text("math-rational-operations", 7, "Rational Number Operations", "Match each calculation to its result.", 5, "match",
            List.of("−4 + 7", "−6 − 2", "−3 × −4", "−15 ÷ 5"),
            List.of("3", "−8", "12", "−3"), 1, 2, 3, 4),
        text("math-scale-drawings", 7, "Read a Scale Drawing", "A map uses 1 cm to represent 4 km. Match each map length to the real distance.", 5, "match",
            List.of("2.5 cm", "3 cm", "4.5 cm", "6 cm"),
            List.of("10 km", "12 km", "18 km", "24 km"), 1, 2, 3, 4),
        text("math-simple-probability", 7, "Spin and Predict", "A fair spinner has 8 equal sectors, 3 red, 2 blue, 2 green, and 1 yellow. Match each event to its probability.", 5, "match",
            List.of("Land on red", "Land on blue or green", "Land on yellow", "Do not land on red"),
            List.of("3/8", "1/2", "1/8", "5/8"), 1, 2, 3, 4),
        text("math-exponent-rules", 8, "Exponent Rules", "Match each expression to its simplified form. Assume x is nonzero.", 5, "match",
            List.of("x² × x³", "(x²)³", "x⁸ ÷ x⁴", "x⁰"),
            List.of("x⁵", "x⁶", "x⁴", "1"), 1, 2, 3, 4),
        text("math-transformations", 8, "Coordinate Transformations", "Start at (2, 3). Match each transformation to its image.", 5, "match",
            List.of("Translate left 1 and up 2", "Reflect across the x-axis", "Reflect across the y-axis", "Rotate 90° counterclockwise about the origin"),
            List.of("(1, 5)", "(2, −3)", "(−2, 3)", "(−3, 2)"), 1, 2, 3, 4),
        text("math-scientific-notation", 8, "Scientific Notation", "Match each number to its scientific notation.", 5, "match",
            List.of("54,000", "0.00072", "3,250,000", "0.0064"),
            List.of("5.4 × 10⁴", "7.2 × 10⁻⁴", "3.25 × 10⁶", "6.4 × 10⁻³"), 1, 2, 3, 4),
        text("math-factor-quadratics", 9, "Factor the Quadratic", "Match each quadratic to its factored form.", 5, "match",
            List.of("x² + 5x + 6", "x² − 9", "x² − 7x + 12", "x² + 2x − 8"),
            List.of("(x + 2)(x + 3)", "(x − 3)(x + 3)", "(x − 3)(x − 4)", "(x + 4)(x − 2)"), 1, 2, 3, 4),
        text("math-linear-inequalities", 9, "Solve Linear Inequalities", "Match each inequality to its solution. Check what happens when dividing by a negative.", 5, "match",
            List.of("2x + 3 > 11", "−3x ≥ 9", "x − 4 ≤ 1", "5 − x < 3"),
            List.of("x > 4", "x ≤ −3", "x ≤ 5", "x > 2"), 1, 2, 3, 4),
        text("math-similar-triangles", 9, "Similar Triangle Scale Factors", "Match each side-length change to the scale factor from original to image.", 5, "match",
            List.of("A side of 4 becomes 10", "A side of 18 becomes 6", "A side of 5 becomes 15", "A side of 8 becomes 12"),
            List.of("5/2", "1/3", "3", "3/2"), 1, 2, 3, 4),
        text("math-quadratic-roots", 10, "Solve Quadratics by Factoring", "Match each equation to its complete set of real solutions.", 5, "match",
            List.of("x² − 5x + 6 = 0", "x² − 16 = 0", "x² + 6x + 9 = 0", "x² + x − 12 = 0"),
            List.of("2 and 3", "−4 and 4", "−3 only", "−4 and 3"), 1, 2, 3, 4),
        text("math-exponential-models", 10, "Growth or Decay?", "Sort each model for positive starting values by how it changes as t increases.", 5, "sort",
            List.of("Exponential growth", "Exponential decay", "Constant"),
            List.of("100 × 1.08ᵗ", "60 × 0.9ᵗ", "25 × 1ᵗ", "8 × 2ᵗ", "500 × 0.5ᵗ", "12 × 1ᵗ"), 1, 2, 3, 1, 2, 3),
        text("math-circle-arcs", 10, "Circle Arcs and Sectors", "A circle has radius 6 cm. Match each measurement to its exact value.", 5, "match",
            List.of("Circumference", "Area of the full circle", "Arc length for a 90° central angle", "Area of a 90° sector"),
            List.of("12π cm", "36π cm²", "3π cm", "9π cm²"), 1, 2, 3, 4)
    );

    record Unit(int grade, String topic, String objective, List<Practice> activities) {}
    record Practice(String id, String title, String directions, List<String> prompts, List<String> answers,
                    List<String> illustrations) {}
    private final List<Template> templates;

    public MathActivityLibrary(ObjectMapper mapper) throws IOException {
        try (var stream = MathActivityLibrary.class.getResourceAsStream("/math-activities/common-core.json")) {
            if (stream == null) throw new IllegalStateException("Missing Common Core activity library");
            List<Unit> units = mapper.readValue(stream, new TypeReference<>() {});
            List<Template> library = new ArrayList<>(STARTER);
            Set<String> ids = new HashSet<>();
            STARTER.forEach(template -> ids.add(template.id()));
            for (var unit : units) for (var practice : unit.activities()) {
                if (!ids.add(practice.id()) || practice.prompts().size() < 2 || practice.prompts().size() > 12 ||
                    practice.prompts().size() != practice.answers().size() ||
                    new HashSet<>(practice.answers()).size() != practice.answers().size()) {
                    throw new IllegalStateException("Invalid math activity " + practice.id());
                }
                int[] targets = java.util.stream.IntStream.rangeClosed(1, practice.prompts().size()).toArray();
                var template = text(practice.id(), unit.grade(), practice.title(), practice.directions(),
                    unit.grade() <= 2 ? 3 : 5, "match", practice.prompts(), practice.answers(), targets);
                var definition = template.activity();
                if (practice.illustrations() != null) {
                    if (practice.illustrations().size() != targets.length) throw new IllegalStateException("Invalid illustrations for " + practice.id());
                    var illustrated = definition.targets().stream().map(target -> new AssignmentActivityController.Target(
                        target.id(), target.label(), null, null, practice.illustrations().get(target.id() - 1))).toList();
                    definition = new AssignmentActivityController.Definition(definition.mode(), illustrated, definition.cards(), null);
                }
                library.add(new Template(template.id(), template.grade(), template.title(), template.instructions(),
                    template.minutes(), definition, null, unit.topic(), unit.objective()));
            }
            templates = List.copyOf(library);
        }
    }

    List<Template> all() { return templates; }

    Template get(String id) {
        return templates.stream().filter(template -> template.id().equals(id)).findFirst()
            .orElseThrow(() -> new org.springframework.web.server.ResponseStatusException(NOT_FOUND, "Math activity not found"));
    }

    private static Template picture(String id, int grade, String title, String instructions, int minutes, String alt,
                                    List<String> targets, List<String> labels) {
        List<AssignmentActivityController.Target> pins = new ArrayList<>();
        List<AssignmentActivityController.Card> cards = new ArrayList<>();
        for (int i = 0; i < targets.size(); i++) {
            double x = targets.size() == 4 ? 0.125 + i * 0.25 : 0.18 + i * 0.32;
            pins.add(new AssignmentActivityController.Target(i + 1, targets.get(i), x, 0.79));
            cards.add(new AssignmentActivityController.Card(i + 1, labels.get(i), i + 1));
        }
        return new Template(id, grade, title, instructions, minutes,
            new AssignmentActivityController.Definition("label", pins, cards, alt), image(id));
    }

    private static Template text(String id, int grade, String title, String instructions, int minutes, String mode,
                                 List<String> labels, List<String> answers, int... key) {
        List<AssignmentActivityController.Target> targets = new ArrayList<>();
        List<AssignmentActivityController.Card> cards = new ArrayList<>();
        for (int i = 0; i < labels.size(); i++) {
            targets.add(new AssignmentActivityController.Target(i + 1, labels.get(i), null, null));
        }
        for (int i = 0; i < answers.size(); i++) {
            cards.add(new AssignmentActivityController.Card(i + 1, answers.get(i), key[i]));
        }
        return new Template(id, grade, title, instructions, minutes,
            new AssignmentActivityController.Definition(mode, targets, cards, null), null);
    }

    private static Template equivalents() {
        return new Template("math-equivalents", 4, "Equivalent Fractions",
            "Sort each fraction into the group with the same value.", 4,
            new AssignmentActivityController.Definition("sort",
                List.of(new AssignmentActivityController.Target(1, "Equal to 1/2", null, null),
                        new AssignmentActivityController.Target(2, "Equal to 1/3", null, null)),
                List.of(new AssignmentActivityController.Card(1, "2/4", 1),
                        new AssignmentActivityController.Card(2, "2/6", 2),
                        new AssignmentActivityController.Card(3, "3/6", 1),
                        new AssignmentActivityController.Card(4, "3/9", 2),
                        new AssignmentActivityController.Card(5, "4/8", 1),
                        new AssignmentActivityController.Card(6, "4/12", 2)), null), null);
    }

    private static String image(String id) {
        try (var stream = MathActivityLibrary.class.getResourceAsStream("/math-activities/" + id + ".png")) {
            if (stream == null) throw new IllegalStateException("Missing activity picture: " + id);
            return "data:image/png;base64," + Base64.getEncoder().encodeToString(stream.readAllBytes());
        } catch (IOException error) {
            throw new IllegalStateException("Unable to load activity picture: " + id, error);
        }
    }
}
