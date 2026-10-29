import type { FoodDiaryEntry, Food, Goals, Recipe } from "@/domain/types";

/** Fixed date used only by test fixtures. Production uses the browser local date. */
export const FIXTURE_DATE = "2026-10-26";

const f = (
  id: string,
  name: string,
  kcal: number,
  protein: number,
  carbs: number,
  fat: number,
  defaultServingGrams: number,
  brand?: string,
): Food => ({
  id,
  name,
  ...(brand ? { brand } : {}),
  defaultServingGrams,
  per100g: { kcal, protein, carbs, fat },
});

export const FOODS: Food[] = [
  f("oats", "Rolled oats", 379, 13.2, 67.7, 6.5, 40),
  f("banana", "Banana", 89, 1.1, 22.8, 0.3, 120),
  f("greek-yogurt", "Greek yogurt, 2%", 73, 9.9, 3.9, 2, 170),
  f("egg", "Egg, whole", 143, 12.6, 0.7, 9.5, 50),
  f("chicken-breast", "Chicken breast, cooked", 165, 31, 0, 3.6, 150),
  f("salmon", "Salmon, baked", 206, 22.1, 0, 12.4, 140),
  f("rice", "White rice, cooked", 130, 2.7, 28.2, 0.3, 180),
  f("quinoa", "Quinoa, cooked", 120, 4.4, 21.3, 1.9, 150),
  f("broccoli", "Broccoli", 34, 2.8, 6.6, 0.4, 90),
  f("avocado", "Avocado", 160, 2, 8.5, 14.7, 70),
  f("olive-oil", "Olive oil", 884, 0, 0, 100, 10),
  f("almonds", "Almonds", 579, 21.2, 21.6, 49.9, 28),
  f("apple", "Apple", 52, 0.3, 13.8, 0.2, 180),
  f("bread", "Wholegrain bread", 247, 13, 41, 3.4, 40),
  f("peanut-butter", "Peanut butter", 588, 25, 20, 50, 32),
  f("milk", "Milk, semi-skimmed", 47, 3.4, 4.8, 1.7, 250),
  f("tofu", "Tofu, firm", 144, 17.3, 2.8, 8.7, 120),
  f("sweet-potato", "Sweet potato, baked", 90, 2, 20.7, 0.2, 150),
  f("spinach", "Spinach", 23, 2.9, 3.6, 0.4, 60),
  f("pasta", "Pasta, cooked", 158, 5.8, 30.9, 0.9, 180),
  f("tomato", "Tomato", 18, 0.9, 3.9, 0.2, 120),
  f("feta", "Feta cheese", 264, 14.2, 4.1, 21.3, 30),
  f("blueberries", "Blueberries", 57, 0.7, 14.5, 0.3, 80),
  f("whey", "Whey protein powder", 400, 80, 8, 6, 30, "Example Nutrition"),
];

const food = (id: string) => {
  const found = FOODS.find((x) => x.id === id);
  if (!found) throw new Error(`Missing fixture food ${id}`);
  return found;
};

export const DEFAULT_GOALS: Goals = { kcal: 2200, protein: 150, carbs: 240, fat: 70 };

/** Test fixtures only — never seeded into guest storage. */
export const INITIAL_ENTRIES: FoodDiaryEntry[] = [
  { id: "d1", date: FIXTURE_DATE, meal: "breakfast", grams: 60, food: food("oats") },
  { id: "d2", date: FIXTURE_DATE, meal: "breakfast", grams: 120, food: food("banana") },
  { id: "d3", date: FIXTURE_DATE, meal: "breakfast", grams: 170, food: food("greek-yogurt") },
  { id: "d4", date: FIXTURE_DATE, meal: "lunch", grams: 150, food: food("chicken-breast") },
  { id: "d5", date: FIXTURE_DATE, meal: "lunch", grams: 180, food: food("rice") },
  { id: "d6", date: FIXTURE_DATE, meal: "lunch", grams: 90, food: food("broccoli") },
  { id: "d7", date: FIXTURE_DATE, meal: "snacks", grams: 28, food: food("almonds") },
  { id: "y1", date: "2026-10-25", meal: "breakfast", grams: 100, food: food("egg") },
  { id: "y2", date: "2026-10-25", meal: "breakfast", grams: 80, food: food("bread") },
  { id: "y3", date: "2026-10-25", meal: "dinner", grams: 140, food: food("salmon") },
  { id: "y4", date: "2026-10-25", meal: "dinner", grams: 150, food: food("sweet-potato") },
];

export const RECIPES: Recipe[] = [
  {
    id: "salmon-bowl",
    name: "Salmon quinoa bowl",
    description: "Baked salmon over quinoa with avocado, spinach and tomato.",
    servings: 2,
    minutes: 30,
    ingredients: [
      { food: food("salmon"), grams: 280 },
      { food: food("quinoa"), grams: 300 },
      { food: food("avocado"), grams: 100 },
      { food: food("spinach"), grams: 80 },
      { food: food("tomato"), grams: 150 },
      { food: food("olive-oil"), grams: 10 },
    ],
    steps: [
      "Bake salmon at 200°C for 15 min.",
      "Cook quinoa.",
      "Assemble bowls with vegetables and oil.",
    ],
  },
  {
    id: "overnight-oats",
    name: "Protein overnight oats",
    description: "Oats, milk, whey and blueberries, soaked overnight.",
    servings: 3,
    minutes: 10,
    ingredients: [
      { food: food("oats"), grams: 150 },
      { food: food("milk"), grams: 450 },
      { food: food("whey"), grams: 60 },
      { food: food("blueberries"), grams: 150 },
    ],
    steps: ["Mix oats, milk and whey.", "Divide into jars, top with berries.", "Chill overnight."],
  },
  {
    id: "tofu-stir-fry",
    name: "Tofu & broccoli stir-fry",
    description: "Crispy tofu with broccoli over rice.",
    servings: 4,
    minutes: 25,
    ingredients: [
      { food: food("tofu"), grams: 400 },
      { food: food("broccoli"), grams: 300 },
      { food: food("rice"), grams: 600 },
      { food: food("olive-oil"), grams: 20 },
    ],
    steps: ["Press and cube tofu.", "Fry tofu until golden.", "Add broccoli, serve over rice."],
  },
  {
    id: "greek-pasta",
    name: "Greek pasta salad",
    description: "Pasta, tomato, spinach and feta with olive oil.",
    servings: 4,
    minutes: 20,
    ingredients: [
      { food: food("pasta"), grams: 500 },
      { food: food("tomato"), grams: 250 },
      { food: food("spinach"), grams: 100 },
      { food: food("feta"), grams: 120 },
      { food: food("olive-oil"), grams: 25 },
    ],
    steps: ["Cook and cool pasta.", "Chop vegetables, crumble feta.", "Toss with oil."],
  },
];
