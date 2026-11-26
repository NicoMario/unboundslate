// --- content --- The built-in templates (v4). Every template has a purpose,
// a duration, a group size and a facilitation script (`steps`), and is laid
// out with the kit's measures so all of them look alike on the stage.
import { columns, GAP, P, PAD, quadrants, TOP, tpl, type BoardTemplate } from "./kit";

const W = 400; // standard column width

export const CATALOG: BoardTemplate[] = [
  // ---------------------------------------------------------------- Brainstorm & ideation
  tpl(
    {
      id: "crazy-8s",
      name: "Crazy 8s",
      category: "Brainstorm & ideation",
      purpose: "Eight rough ideas per person in eight minutes, then the best ones voted up.",
      minutes: 25,
      group: [2, 10],
      keywords: ["sketch", "ideas", "design sprint"],
      steps: [
        { title: "Frame the question", minutes: 3, prompt: "Read the How might we question aloud and agree on it.", frame: "How might we", mode: "discuss" },
        { title: "Eight ideas", minutes: 8, prompt: "One idea per box, one minute each. Rough is fine, no talking.", frame: "Idea 1", mode: "private" },
        { title: "Show and tell", minutes: 8, prompt: "Each person presents their eight in under a minute.", mode: "present" },
        { title: "Vote", minutes: 4, prompt: "Three votes each on the ideas worth building.", mode: "vote" },
        { title: "Pick", minutes: 2, prompt: "Name the top idea and who takes it further.", mode: "discuss" },
      ],
    },
    (k) => {
      const w = 300;
      const total = 4 * w + 3 * GAP;
      k.heading("Crazy 8s", "Eight rough ideas in eight minutes. One minute per box, no talking.", total);
      k.area("How might we", 0, TOP, total, 240, { color: "5", hint: "The question everyone answers", prompts: ["How might we make invoicing feel effortless?"], size: 144, promptColor: "5" });
      for (let i = 0; i < 8; i++) {
        const x = (i % 4) * (w + GAP);
        const y = TOP + 240 + GAP + Math.floor(i / 4) * (280 + GAP);
        k.area(`Idea ${i + 1}`, x, y, w, 280, i === 0 ? { hint: "Minute 1", prompts: ["A rough idea, one line"] } : {});
      }
    },
  ),
  tpl(
    {
      id: "round-robin",
      name: "Round-robin brainstorm",
      category: "Brainstorm & ideation",
      purpose: "Ideas passed around the group: each round builds on the last, so quiet voices count as much as loud ones.",
      minutes: 30,
      group: [3, 8],
      keywords: ["brainwriting", "ideas", "6-3-5"],
      steps: [
        { title: "Question", minutes: 2, prompt: "Agree on the question in the top frame.", frame: "Question", mode: "discuss" },
        { title: "Round 1: idea", minutes: 5, prompt: "Everyone writes one idea, silently.", frame: "Round 1 · Idea", mode: "private" },
        { title: "Round 2: build", minutes: 5, prompt: "Take your neighbour's idea and make it better.", frame: "Round 2 · Build on it", mode: "silent" },
        { title: "Round 3: risk", minutes: 5, prompt: "What could make it fail?", frame: "Round 3 · What could fail", mode: "silent" },
        { title: "Round 4: fix", minutes: 5, prompt: "Answer the risk with a change.", frame: "Round 4 · Fix it", mode: "silent" },
        { title: "Vote and discuss", minutes: 8, prompt: "Two votes each, then talk about the top three.", mode: "vote" },
      ],
    },
    (k) => {
      const total = 4 * W + 3 * GAP;
      k.heading("Round-robin brainstorm", "Write, pass on, build. Every round works on someone else's note.", total);
      k.area("Question", 0, TOP, total, 240, { color: "5", hint: "What are we solving?", prompts: ["How might we onboard a new client in one day?"], size: 144, promptColor: "5" });
      const y = TOP + 240 + GAP;
      columns(
        k,
        [
          { label: "Round 1 · Idea", color: "3", hint: "One idea each", prompts: ["A welcome call on day one"] },
          { label: "Round 2 · Build on it", color: "2", hint: "Make your neighbour's idea better", prompts: ["…with a shared checklist"] },
          { label: "Round 3 · What could fail", color: "1", hint: "The risk in it", prompts: ["Nobody owns the checklist"] },
          { label: "Round 4 · Fix it", color: "4", hint: "Answer the risk", prompts: ["The account lead owns it"] },
        ],
        W,
        560,
        y,
      );
    },
  ),
  tpl(
    {
      id: "mind-map",
      name: "Mind map",
      category: "Brainstorm & ideation",
      purpose: "A topic in the middle and branches around it. Tab adds a child, Enter a sibling.",
      minutes: 20,
      group: [1, 8],
      keywords: ["brainstorm", "tree", "topic"],
      steps: [
        { title: "Name the topic", minutes: 2, prompt: "Write the topic in the centre.", mode: "discuss" },
        { title: "Branches", minutes: 10, prompt: "Add a branch per aspect; Tab for children, Enter for siblings.", mode: "silent" },
        { title: "Tidy", minutes: 3, prompt: "Arrange → Mind map layout lines the branches up.", mode: "discuss" },
        { title: "Mark the hot spots", minutes: 5, prompt: "Vote on the branches to work on first.", mode: "vote" },
      ],
    },
    (k) => {
      k.heading("Mind map", "A topic in the middle, branches around it. Tab adds a child, Enter a sibling.", 1040);
      k.frame("Mind map", 0, TOP, 1040, 3 * 200 + 2 * GAP + 2 * PAD);
      const cx = 400;
      const cy = TOP + PAD + 200 + GAP + 44;
      const c = k.shape("rounded", "Topic", cx, cy, 240, 112, "5");
      const spots: [number, number, "left" | "right" | "top" | "bottom"][] = [
        [PAD, TOP + PAD, "left"],
        [PAD, TOP + PAD + 200 + GAP, "left"],
        [PAD, TOP + PAD + 2 * (200 + GAP), "left"],
        [1040 - PAD - 200, TOP + PAD, "right"],
        [1040 - PAD - 200, TOP + PAD + 200 + GAP, "right"],
        [1040 - PAD - 200, TOP + PAD + 2 * (200 + GAP), "right"],
      ];
      const ideas = ["Who it is for", "What it costs", "Risks", "Channels", "Timing", "Partners"];
      spots.forEach(([x, y, side], i) => {
        const s = k.sticky(ideas[i], x, y, { size: 200, color: ["3", "2", "1", "4", "6", "5"][i] });
        k.link(c, s, { fromSide: side, toSide: side === "left" ? "right" : "left", curved: true });
      });
    },
  ),

  // ---------------------------------------------------------------- Strategy
  tpl(
    {
      id: "lean-canvas",
      name: "Lean Canvas",
      category: "Strategy",
      purpose: "A one-page business model for a new product: problem first, then the solution and how it earns.",
      minutes: 45,
      group: [2, 6],
      keywords: ["startup", "business model", "ash maurya"],
      credit: "Based on the Lean Canvas by Ash Maurya (CC BY-SA 3.0)",
      steps: [
        { title: "Customers and problems", minutes: 10, prompt: "Who has the problem, and what are their top three problems?", frame: "Customer segments", mode: "silent" },
        { title: "Value proposition", minutes: 8, prompt: "One clear message: why you are different and worth attention.", frame: "Unique value proposition", mode: "discuss" },
        { title: "Solution and metrics", minutes: 8, prompt: "The smallest solution per problem, and the numbers that show it works.", frame: "Solution", mode: "silent" },
        { title: "Channels and advantage", minutes: 7, prompt: "How you reach customers, and what cannot be copied or bought.", frame: "Channels", mode: "silent" },
        { title: "Costs and revenue", minutes: 7, prompt: "What it costs to run, how it earns.", frame: "Revenue streams", mode: "silent" },
        { title: "Riskiest assumption", minutes: 5, prompt: "Vote on the box you are least sure about.", mode: "vote" },
      ],
    },
    (k) => {
      const w = 320;
      const tall = 720;
      const half = (tall - GAP) / 2;
      const total = 5 * w + 4 * GAP;
      k.heading("Lean Canvas", "A one-page business model. Start with the customer and the problem.", total);
      const x = (i: number) => i * (w + GAP);
      k.area("Problem", x(0), TOP, w, tall, { color: "1", hint: "Top three problems", prompts: ["Invoices take two hours a week"] });
      k.area("Solution", x(1), TOP, w, half, { hint: "One feature per problem", prompts: ["Invoice from a timesheet"] });
      k.area("Key metrics", x(1), TOP + half + GAP, w, half, { hint: "The numbers that matter", prompts: ["Invoices sent per week"] });
      k.area("Unique value proposition", x(2), TOP, w, tall, { color: "3", hint: "Why you, in one sentence", prompts: ["Paid in days, not weeks"] });
      k.area("Unfair advantage", x(3), TOP, w, half, { hint: "Cannot be copied or bought", prompts: ["Data from 4,000 freelancers"] });
      k.area("Channels", x(3), TOP + half + GAP, w, half, { hint: "How customers find you", prompts: ["Accountant referrals"] });
      k.area("Customer segments", x(4), TOP, w, tall, { color: "5", hint: "Who has the problem; early adopters", prompts: ["Freelance designers"] });
      const bw = (total - GAP) / 2;
      k.area("Cost structure", 0, TOP + tall + GAP, bw, 304, { color: "2", hint: "What it costs to run", prompts: ["Hosting, support, payment fees"] });
      k.area("Revenue streams", bw + GAP, TOP + tall + GAP, bw, 304, { color: "4", hint: "How it earns", prompts: ["€12 per month per seat"] });
    },
  ),
  tpl(
    {
      id: "bmc",
      name: "Business Model Canvas",
      category: "Strategy",
      purpose: "The nine building blocks of how an organisation creates, delivers and captures value.",
      minutes: 60,
      group: [3, 8],
      keywords: ["osterwalder", "business model", "nine blocks"],
      credit: "Based on the Business Model Canvas by Strategyzer AG (CC BY-SA 3.0)",
      steps: [
        { title: "Customer segments", minutes: 8, prompt: "For whom do we create value? Most important first.", frame: "Customer segments", mode: "silent" },
        { title: "Value propositions", minutes: 8, prompt: "What do we deliver to each segment?", frame: "Value propositions", mode: "silent" },
        { title: "Channels and relationships", minutes: 10, prompt: "How do we reach them, and what relationship do they expect?", frame: "Channels", mode: "silent" },
        { title: "Revenue", minutes: 6, prompt: "What are they willing to pay for, and how?", frame: "Revenue streams", mode: "discuss" },
        { title: "Resources, activities, partners", minutes: 12, prompt: "What does the model need, do and buy in?", frame: "Key resources", mode: "silent" },
        { title: "Costs", minutes: 6, prompt: "The most important costs of the model.", frame: "Cost structure", mode: "silent" },
        { title: "Read it as a story", minutes: 10, prompt: "One person tells the model from right to left; mark gaps.", mode: "present" },
      ],
    },
    (k) => {
      const w = 320;
      const tall = 720;
      const half = (tall - GAP) / 2;
      const total = 5 * w + 4 * GAP;
      k.heading("Business Model Canvas", "How the organisation creates, delivers and captures value. Fill it from the right.", total);
      const x = (i: number) => i * (w + GAP);
      k.area("Key partners", x(0), TOP, w, tall, { hint: "Who helps us; what they do", prompts: ["Payment provider"] });
      k.area("Key activities", x(1), TOP, w, half, { hint: "What the model needs us to do", prompts: ["Run the platform"] });
      k.area("Key resources", x(1), TOP + half + GAP, w, half, { hint: "What it needs us to have", prompts: ["The product team"] });
      k.area("Value propositions", x(2), TOP, w, tall, { color: "3", hint: "What we deliver to each segment", prompts: ["Paid in days, not weeks"] });
      k.area("Customer relationships", x(3), TOP, w, half, { hint: "What each segment expects", prompts: ["Self-service"] });
      k.area("Channels", x(3), TOP + half + GAP, w, half, { hint: "How we reach them", prompts: ["App stores"] });
      k.area("Customer segments", x(4), TOP, w, tall, { color: "5", hint: "For whom we create value", prompts: ["Small agencies"] });
      const bw = (total - GAP) / 2;
      k.area("Cost structure", 0, TOP + tall + GAP, bw, 304, { color: "2", hint: "The most important costs", prompts: ["Salaries"] });
      k.area("Revenue streams", bw + GAP, TOP + tall + GAP, bw, 304, { color: "4", hint: "What they pay for, and how", prompts: ["Subscriptions"] });
    },
  ),
  tpl(
    {
      id: "value-proposition",
      name: "Value Proposition Canvas",
      category: "Strategy",
      purpose: "Match what you offer to the jobs, pains and gains of one customer segment.",
      minutes: 45,
      group: [2, 6],
      keywords: ["fit", "jobs to be done", "pains", "gains"],
      credit: "Based on the Value Proposition Canvas by Strategyzer AG (CC BY-SA 3.0)",
      steps: [
        { title: "Customer jobs", minutes: 8, prompt: "What is the customer trying to get done?", frame: "Customer jobs", mode: "silent" },
        { title: "Pains and gains", minutes: 10, prompt: "What annoys them, what would delight them?", frame: "Pains", mode: "silent" },
        { title: "Products and services", minutes: 6, prompt: "What we offer them.", frame: "Products & services", mode: "silent" },
        { title: "Relievers and creators", minutes: 12, prompt: "For each pain and gain: how does the offer answer it?", frame: "Pain relievers", mode: "silent" },
        { title: "Check the fit", minutes: 9, prompt: "Connect relievers to pains, creators to gains. What is left over?", mode: "discuss" },
      ],
    },
    (k) => {
      const inner = 360;
      const box = PAD + inner + PAD;
      const h = 3 * 280 + 2 * GAP + 2 * PAD + 40;
      const total = 2 * box + 96;
      k.heading("Value Proposition Canvas", "Match the offer on the left to the customer on the right.", total);
      k.frame("Value map", 0, TOP, box, h, "3");
      k.frame("Customer profile", box + 96, TOP, box, h, "5");
      const y = (i: number) => TOP + PAD + 40 + i * (280 + GAP);
      k.area("Products & services", PAD, y(0), inner, 280, { hint: "What we offer", prompts: ["Automatic reminders"] });
      k.area("Gain creators", PAD, y(1), inner, 280, { color: "4", hint: "How we create the gains", prompts: ["Paid twice as fast"] });
      k.area("Pain relievers", PAD, y(2), inner, 280, { color: "1", hint: "How we take pains away", prompts: ["No chasing by email"] });
      const rx = box + 96 + PAD;
      k.area("Customer jobs", rx, y(0), inner, 280, { hint: "What they try to get done", prompts: ["Get paid on time"] });
      k.area("Gains", rx, y(1), inner, 280, { color: "4", hint: "What would delight them", prompts: ["Fewer awkward calls"] });
      k.area("Pains", rx, y(2), inner, 280, { color: "1", hint: "What annoys or blocks them", prompts: ["Late payers"] });
    },
  ),
  tpl(
    {
      id: "swot",
      name: "SWOT",
      category: "Strategy",
      purpose: "Strengths and weaknesses inside, opportunities and threats outside, on one page.",
      minutes: 40,
      group: [3, 10],
      keywords: ["analysis", "strategy"],
      steps: [
        { title: "Silent writing", minutes: 10, prompt: "Everyone fills all four boxes, one point per sticky.", mode: "private" },
        { title: "Reveal and cluster", minutes: 10, prompt: "Reveal, then cluster duplicates in each box.", mode: "cluster" },
        { title: "Vote", minutes: 5, prompt: "Three votes per box on what matters most.", mode: "vote" },
        { title: "So what?", minutes: 15, prompt: "Pair a strength with an opportunity, a weakness with a threat: what do we do?", mode: "discuss" },
      ],
    },
    (k) => {
      k.heading("SWOT", "Strengths and weaknesses inside; opportunities and threats outside.", 1288);
      quadrants(
        k,
        [
          { label: "Strengths", color: "4", hint: "What we do well (inside)", prompts: ["Loyal first customers"] },
          { label: "Weaknesses", color: "1", hint: "Where we fall short (inside)", prompts: ["One person knows billing"] },
          { label: "Opportunities", color: "5", hint: "What we could use (outside)", prompts: ["E-invoicing becomes law"] },
          { label: "Threats", color: "2", hint: "What could hurt us (outside)", prompts: ["A bank launches the same"] },
        ],
        { axisY: "Top: inside\nBottom: outside", axisX: "Left: helpful · right: harmful" },
      );
    },
  ),
  tpl(
    {
      id: "stakeholders",
      name: "Stakeholder map",
      category: "Strategy",
      purpose: "Who has influence and who cares, so the plan says how to work with each of them.",
      minutes: 30,
      group: [2, 8],
      keywords: ["power", "interest", "influence"],
      steps: [
        { title: "List the people", minutes: 8, prompt: "One sticky per person or group affected by the project.", mode: "silent" },
        { title: "Place them", minutes: 10, prompt: "Move each into the box for their influence and interest.", mode: "discuss" },
        { title: "Plan", minutes: 12, prompt: "For each 'manage closely': who talks to them, how often?", frame: "Manage closely", mode: "discuss" },
      ],
    },
    (k) => {
      k.heading("Stakeholder map", "Influence up, interest to the right. The top right needs the most care.", 1288);
      quadrants(
        k,
        [
          { label: "Keep satisfied", color: "2", hint: "High influence, low interest", prompts: ["Finance director"] },
          { label: "Manage closely", color: "1", hint: "High influence, high interest", prompts: ["Head of operations"] },
          { label: "Monitor", hint: "Low influence, low interest", prompts: ["Facilities"] },
          { label: "Keep informed", color: "5", hint: "Low influence, high interest", prompts: ["Support team"] },
        ],
        { axisY: "Influence ↑", axisX: "Interest → higher to the right" },
      );
    },
  ),

  // ---------------------------------------------------------------- Retrospective
  tpl(
    {
      id: "start-stop-continue",
      name: "Start, stop, continue",
      category: "Retrospective",
      purpose: "A quick retrospective that ends with three kinds of concrete change.",
      minutes: 30,
      group: [3, 12],
      keywords: ["retro", "sprint", "feedback"],
      steps: [
        { title: "Silent writing", minutes: 7, prompt: "Write what we should start, stop and continue. One point per sticky.", mode: "private" },
        { title: "Reveal and cluster", minutes: 8, prompt: "Reveal, read aloud, group duplicates.", mode: "cluster" },
        { title: "Vote", minutes: 5, prompt: "Three votes each.", mode: "vote" },
        { title: "Actions", minutes: 10, prompt: "Turn the top three into actions with an owner (Arrange → Backlog).", mode: "discuss" },
      ],
    },
    (k) => {
      k.heading("Start, stop, continue", "What should we start doing, stop doing and keep doing?", 3 * W + 2 * GAP);
      columns(k, [
        { label: "Start", color: "4", hint: "What we should begin doing", prompts: ["Demo every Friday"] },
        { label: "Stop", color: "1", hint: "What does not help us", prompts: ["Meetings without an agenda"] },
        { label: "Continue", color: "5", hint: "What works; keep it", prompts: ["Pairing on reviews"] },
      ]);
    },
  ),
  tpl(
    {
      id: "4ls",
      name: "4Ls retrospective",
      category: "Retrospective",
      purpose: "Liked, learned, lacked, longed for: a retrospective that looks at feelings and facts.",
      minutes: 45,
      group: [3, 12],
      keywords: ["retro", "liked learned lacked longed"],
      steps: [
        { title: "Silent writing", minutes: 10, prompt: "Fill the four boxes privately.", mode: "private" },
        { title: "Reveal and read", minutes: 12, prompt: "Each box in turn: authors read their notes.", mode: "present" },
        { title: "Cluster and vote", minutes: 10, prompt: "Group duplicates, then three votes each.", mode: "vote" },
        { title: "Actions", minutes: 13, prompt: "One action for each of Lacked and Longed for.", mode: "discuss" },
      ],
    },
    (k) => {
      k.heading("4Ls retrospective", "Liked, learned, lacked, longed for.", 1088);
      quadrants(k, [
        { label: "Liked", color: "4", hint: "What we enjoyed", prompts: ["The client workshop"] },
        { label: "Learned", color: "5", hint: "What we found out", prompts: ["Estimates need a buffer"] },
        { label: "Lacked", color: "1", hint: "What was missing", prompts: ["Test data"] },
        { label: "Longed for", color: "6", hint: "What we wished we had", prompts: ["A shared calendar"] },
      ]);
    },
  ),
  tpl(
    {
      id: "sailboat",
      name: "Sailboat retrospective",
      category: "Retrospective",
      purpose: "Wind, anchors, rocks and the island: what moves the team, what holds it back, what lies ahead.",
      minutes: 45,
      group: [3, 12],
      keywords: ["retro", "speedboat", "metaphor"],
      steps: [
        { title: "The island", minutes: 5, prompt: "Agree on the goal we sail towards.", frame: "Island", mode: "discuss" },
        { title: "Wind and anchors", minutes: 10, prompt: "What pushes us forward, what holds us back?", frame: "Wind", mode: "private" },
        { title: "Rocks", minutes: 5, prompt: "Risks ahead.", frame: "Rocks", mode: "private" },
        { title: "Cluster and vote", minutes: 10, prompt: "Group, then three votes each.", mode: "vote" },
        { title: "Actions", minutes: 15, prompt: "Lift the top anchor, steer round the top rock.", mode: "discuss" },
      ],
    },
    (k) => {
      k.heading("Sailboat retrospective", "Wind moves us, anchors hold us back, rocks lie ahead, the island is the goal.", 1088);
      quadrants(k, [
        { label: "Wind", color: "4", hint: "What pushes us forward", prompts: ["Fast client feedback"] },
        { label: "Island", color: "5", hint: "The goal we sail towards", prompts: ["Launch in March"] },
        { label: "Anchors", color: "2", hint: "What holds us back", prompts: ["Manual deploys"] },
        { label: "Rocks", color: "1", hint: "Risks ahead", prompts: ["Key person on leave"] },
      ]);
    },
  ),

  // ---------------------------------------------------------------- Research
  tpl(
    {
      id: "empathy",
      name: "Empathy map",
      category: "Research",
      purpose: "What one person says, thinks, does and feels, from interviews, with their pains and gains.",
      minutes: 40,
      group: [2, 6],
      keywords: ["persona", "user research", "interview"],
      steps: [
        { title: "Pick the person", minutes: 3, prompt: "Name the persona and their situation.", frame: "Persona", mode: "discuss" },
        { title: "Says and does", minutes: 10, prompt: "Quotes and observed behaviour from the interviews.", frame: "Says", mode: "silent" },
        { title: "Thinks and feels", minutes: 10, prompt: "What they might not say aloud.", frame: "Thinks", mode: "silent" },
        { title: "Pains and gains", minutes: 10, prompt: "Summarise what hurts and what they hope for.", frame: "Pains", mode: "discuss" },
        { title: "Insights", minutes: 7, prompt: "Vote on the two insights that surprise us most.", mode: "vote" },
      ],
    },
    (k) => {
      const w = 520;
      const total = 2 * w + GAP;
      k.heading("Empathy map", "One person, from the interviews: what they say, think, do and feel.", total);
      const pid = k.frame("Persona", 0, TOP, total, 272, "5");
      void pid;
      k.shape("actor", "Persona", PAD, TOP + PAD + 24, 96, 144, "5");
      k.text("Name, role and situation of the person we interviewed", PAD + 128, TOP + PAD, 480, 40, 15);
      k.sticky("Mara, office manager at Globex", PAD + 128, TOP + PAD + 48, { color: "5" });
      const top = TOP + 272 + GAP;
      quadrants(
        k,
        [
          { label: "Says", hint: "Quotes from the interview", prompts: ["“I hate chasing payments”"] },
          { label: "Thinks", hint: "What she might not say", prompts: ["Am I the bad guy?"] },
          { label: "Does", hint: "Observed behaviour", prompts: ["Checks the bank daily"] },
          { label: "Feels", hint: "Emotions", prompts: ["Anxious at month end"] },
        ],
        { top, h: 304 },
      );
      const by = top + 2 * 304 + 2 * GAP;
      k.area("Pains", 0, by, w, 280, { color: "1", hint: "Fears, frustrations, obstacles", prompts: ["Late payers"] });
      k.area("Gains", w + GAP, by, w, 280, { color: "4", hint: "Wants, needs, measures of success", prompts: ["Paid within a week"] });
    },
  ),
  tpl(
    {
      id: "affinity",
      name: "Affinity mapping",
      category: "Research",
      purpose: "Raw research notes grouped into themes; Arrange → Cluster by topic does the first pass on the device.",
      minutes: 45,
      group: [2, 8],
      keywords: ["synthesis", "clustering", "themes", "research"],
      steps: [
        { title: "Dump", minutes: 10, prompt: "One observation per sticky into Raw notes. Quotes, not interpretations.", frame: "Raw notes", mode: "silent" },
        { title: "First pass", minutes: 3, prompt: "Arrange → Cluster by topic, review the preview, apply.", mode: "cluster" },
        { title: "Refine", minutes: 15, prompt: "Move notes between themes, rename themes as insights.", mode: "discuss" },
        { title: "Vote", minutes: 5, prompt: "Three votes on the themes to act on.", mode: "vote" },
        { title: "Write up", minutes: 12, prompt: "Arrange → Summary writes the note.", mode: "discuss" },
      ],
    },
    (k) => {
      const raw = 4 * P + 3 * 16 + 2 * PAD;
      const tw = 400;
      const total = raw + GAP + 2 * tw + GAP;
      k.heading("Affinity mapping", "Observations first, themes second. Quote what people said.", total);
      k.area("Raw notes", 0, TOP, raw, 720, {
        hint: "One observation per sticky",
        prompts: ["Exports take too long", "“I never find the invoice”", "Uses Excel on the side", "Calls support twice a week", "Mobile app crashes", "Wants a weekly report"],
      });
      const th = (720 - GAP) / 2;
      k.area("Theme A", raw + GAP, TOP, tw, th, { color: "5", hint: "Name it as an insight" });
      k.area("Theme B", raw + GAP + tw + GAP, TOP, tw, th, { color: "4" });
      k.area("Theme C", raw + GAP, TOP + th + GAP, tw, th, { color: "6" });
      k.area("Theme D", raw + GAP + tw + GAP, TOP + th + GAP, tw, th, { color: "2" });
    },
  ),
  tpl(
    {
      id: "journey",
      name: "Customer journey map",
      category: "Research",
      purpose: "The stages a customer goes through, with actions, touchpoints, feelings, pains and opportunities per stage.",
      minutes: 60,
      group: [3, 8],
      keywords: ["experience", "touchpoints", "cx", "service"],
      steps: [
        { title: "Stages", minutes: 5, prompt: "Agree on the stages across the top; rename them if needed.", mode: "discuss" },
        { title: "Actions and touchpoints", minutes: 15, prompt: "What does the customer do, where do they meet us?", frame: "Actions", mode: "silent" },
        { title: "Thoughts and feelings", minutes: 10, prompt: "What goes through their head at each stage?", frame: "Feelings", mode: "silent" },
        { title: "Pain points", minutes: 10, prompt: "Where it hurts.", frame: "Pain points", mode: "silent" },
        { title: "Opportunities", minutes: 15, prompt: "For the worst pains: what could we do?", frame: "Opportunities", mode: "discuss" },
        { title: "Vote", minutes: 5, prompt: "Three votes on the opportunities.", mode: "vote" },
      ],
    },
    (k) => {
      const stages = ["Discover", "Consider", "Buy", "Use", "Recommend"];
      const col = 240;
      const lw = PAD + stages.length * col + PAD;
      k.heading("Customer journey map", "Stages across, lanes down. Fill one lane at a time.", lw);
      stages.forEach((s, i) => k.text(s, PAD + i * col, TOP, col - 16, 32, 20));
      const lanes: [string, string, string][] = [
        ["Actions", "3", "Searches for a tool"],
        ["Touchpoints", "", "Comparison site"],
        ["Thoughts", "6", "Is this worth it?"],
        ["Feelings", "2", "Curious, unsure"],
        ["Pain points", "1", "Pricing is unclear"],
        ["Opportunities", "4", "A price calculator"],
      ];
      lanes.forEach(([label, color, prompt], i) => {
        const y = TOP + 32 + GAP + i * (208 + GAP);
        k.frame(label, 0, y, lw, 208, color);
        k.sticky(prompt, PAD, y + 32, { color: color || "3", size: 144 });
      });
    },
  ),

  // ---------------------------------------------------------------- Process & mapping
  tpl(
    {
      id: "process-map",
      name: "Process map (swimlanes)",
      category: "Process & mapping",
      purpose: "A process across roles with BPMN-like shapes: start and end events, tasks, a gateway, a data store.",
      minutes: 45,
      group: [2, 8],
      keywords: ["bpmn", "swimlane", "workflow", "as-is"],
      steps: [
        { title: "Roles", minutes: 5, prompt: "Name a lane per role or system.", mode: "discuss" },
        { title: "Happy path", minutes: 15, prompt: "From the start event to the end, one task per shape.", mode: "discuss" },
        { title: "Decisions and exceptions", minutes: 10, prompt: "Add gateways and the paths that branch off.", mode: "discuss" },
        { title: "Pain points", minutes: 10, prompt: "Red stickies where time or quality is lost.", mode: "silent" },
        { title: "Spec", minutes: 5, prompt: "Arrange → Spec writes the process as a note.", mode: "discuss" },
      ],
    },
    (k) => {
      const lw = 1640;
      const lh = 240;
      k.heading("Process map (swimlanes)", "One lane per role. Events are circles, tasks rounded boxes, decisions diamonds.", lw);
      const lane = (i: number) => TOP + i * (lh + GAP);
      ["Customer", "Sales", "Operations"].forEach((l, i) => k.frame(l, 0, lane(i), lw, lh));
      k.area("Pain points", 0, lane(3), lw, 272, { color: "1", hint: "Where time or quality is lost", prompts: ["Approval waits two days"], size: 144 });
      const mid = (i: number, h: number) => lane(i) + (lh - h) / 2;
      const start = k.shape("circle", "Order placed", 64, mid(0, 96), 96, 96, "4");
      const check = k.shape("rounded", "Check order", 256, mid(1, 96), 208, 96);
      const gate = k.shape("decision", "Complete?", 560, mid(1, 112), 176, 112, "3");
      const ask = k.shape("rounded", "Ask for details", 560, mid(0, 96), 208, 96);
      const pick = k.shape("rounded", "Pick and pack", 848, mid(2, 96), 208, 96);
      const stock = k.shape("database", "Stock", 1136, mid(2, 120), 144, 120);
      const ship = k.shape("rounded", "Ship", 1136, mid(1, 96), 208, 96);
      const end = k.shape("circle", "Delivered", 1440, mid(0, 96), 96, 96, "4");
      k.link(start, check, { fromSide: "bottom", toSide: "left" });
      k.link(check, gate, { fromSide: "right", toSide: "left" });
      k.link(gate, pick, { label: "yes", fromSide: "bottom", toSide: "left" });
      k.link(gate, ask, { label: "no", fromSide: "top", toSide: "bottom" });
      k.link(ask, check, { fromSide: "left", toSide: "top" });
      k.link(pick, stock, { fromSide: "right", toSide: "left" });
      k.link(pick, ship, { fromSide: "top", toSide: "left" });
      k.link(ship, end, { fromSide: "right", toSide: "bottom" });
    },
  ),
  tpl(
    {
      id: "flowchart",
      name: "Flowchart",
      category: "Process & mapping",
      purpose: "Start, steps, a decision and the end, with right-angled connectors.",
      minutes: 20,
      group: [1, 6],
      keywords: ["flow", "diagram", "decision"],
      steps: [
        { title: "Start and end", minutes: 3, prompt: "Where does it begin, where does it stop?", mode: "discuss" },
        { title: "Steps", minutes: 10, prompt: "The steps between; drag a side handle to add the next one.", mode: "discuss" },
        { title: "Branches", minutes: 7, prompt: "Decisions and their yes/no paths.", mode: "discuss" },
      ],
    },
    (k) => {
      k.heading("Flowchart", "Drag from a side handle to add the next step; it connects itself.", 1232 + 2 * PAD);
      k.frame("Process", 0, TOP, 1232 + 2 * PAD, 400);
      const y = TOP + PAD + 40;
      const x0 = PAD;
      const s = k.shape("terminator", "Start", x0, y + 12, 176, 64, "4");
      const a = k.shape("rect", "Step 1", x0 + 256, y, 192, 88);
      const d = k.shape("decision", "Check?", x0 + 528, y - 12, 176, 112, "3");
      const yes = k.shape("rect", "Step 2", x0 + 784, y, 192, 88);
      const e = k.shape("terminator", "End", x0 + 1056, y + 12, 176, 64, "4");
      const no = k.shape("rect", "Fix", x0 + 528, y + 200, 176, 88, "1");
      k.link(s, a, { fromSide: "right", toSide: "left" });
      k.link(a, d, { fromSide: "right", toSide: "left" });
      k.link(d, yes, { label: "yes", fromSide: "right", toSide: "left" });
      k.link(yes, e, { fromSide: "right", toSide: "left" });
      k.link(d, no, { label: "no", fromSide: "bottom", toSide: "top" });
      k.link(no, a, { fromSide: "left", toSide: "bottom" });
    },
  ),
  tpl(
    {
      id: "architecture",
      name: "System architecture",
      category: "Process & mapping",
      purpose: "Clients, services, data and external systems, with the protocols between them.",
      minutes: 30,
      group: [1, 6],
      keywords: ["c4", "diagram", "services", "infrastructure"],
      steps: [
        { title: "Users and clients", minutes: 5, prompt: "Who uses the system, through what?", frame: "Clients", mode: "discuss" },
        { title: "Services", minutes: 10, prompt: "The parts we run.", frame: "Platform", mode: "discuss" },
        { title: "Data and outside", minutes: 8, prompt: "Where data lives, what we call outside.", frame: "Data", mode: "discuss" },
        { title: "Connections", minutes: 7, prompt: "Label every arrow with its protocol.", mode: "discuss" },
      ],
    },
    (k) => {
      k.heading("System architecture", "Users on the left, data on the right. Label every arrow.", 1280);
      k.frame("Clients", 0, TOP, 288, 432);
      k.frame("Platform", 336, TOP, 560, 432, "5");
      k.frame("Data", 944, TOP, 288, 432);
      const u = k.shape("actor", "User", 96, TOP + 40, 96, 128);
      const app = k.shape("rect", "Web app", 48, TOP + 264, 192, 88);
      const api = k.shape("service", "API", 376, TOP + 72, 208, 96);
      const worker = k.shape("rounded", "Worker", 648, TOP + 72, 208, 96);
      const ext = k.shape("cloud", "Payment provider", 512, TOP + 256, 208, 128);
      const db = k.shape("database", "Postgres", 1016, TOP + 48, 144, 120);
      const store = k.shape("database", "Object store", 1016, TOP + 248, 144, 120);
      k.link(u, app, { label: "uses", fromSide: "bottom", toSide: "top" });
      k.link(app, api, { label: "HTTPS", fromSide: "right", toSide: "left" });
      k.link(api, worker, { label: "jobs", fromSide: "right", toSide: "left" });
      k.link(api, ext, { label: "charges", fromSide: "bottom", toSide: "left" });
      k.link(worker, db, { label: "SQL", fromSide: "top", toSide: "top" });
      k.link(worker, store, { label: "files", fromSide: "right", toSide: "left" });
    },
  ),

  // ---------------------------------------------------------------- Planning
  tpl(
    {
      id: "roadmap",
      name: "Roadmap: now, next, later",
      category: "Planning",
      purpose: "Outcomes in three horizons instead of dates: committed now, shaped next, open later.",
      minutes: 40,
      group: [2, 8],
      keywords: ["now next later", "planning", "outcomes"],
      steps: [
        { title: "Now", minutes: 10, prompt: "What we are committed to; outcomes, not features.", frame: "Now", mode: "discuss" },
        { title: "Next", minutes: 10, prompt: "What we are shaping.", frame: "Next", mode: "silent" },
        { title: "Later", minutes: 10, prompt: "Bets and ideas, deliberately vague.", frame: "Later", mode: "silent" },
        { title: "Check", minutes: 10, prompt: "Is Now small enough? Vote on what moves out.", mode: "vote" },
      ],
    },
    (k) => {
      k.heading("Roadmap: now, next, later", "Outcomes, not dates. The further right, the less certain.", 3 * W + 2 * GAP);
      columns(k, [
        { label: "Now", color: "4", hint: "Committed, in progress", prompts: ["Clients pay online"] },
        { label: "Next", color: "5", hint: "Being shaped", prompts: ["Reminders by SMS"] },
        { label: "Later", color: "6", hint: "Ideas and bets", prompts: ["A marketplace"] },
      ]);
    },
  ),
  tpl(
    {
      id: "impact-effort",
      name: "Impact / effort matrix",
      category: "Planning",
      purpose: "Sort ideas by impact and effort so the quick wins are obvious.",
      minutes: 25,
      group: [2, 10],
      keywords: ["prioritise", "prioritize", "2x2", "quick wins"],
      steps: [
        { title: "Bring the ideas", minutes: 5, prompt: "Paste or write the ideas next to the matrix.", mode: "silent" },
        { title: "Place them", minutes: 12, prompt: "Move each idea; argue only about the ones on a border.", mode: "discuss" },
        { title: "Commit", minutes: 8, prompt: "Pick the quick wins; Arrange → Backlog turns them into tasks.", frame: "Quick wins", mode: "discuss" },
      ],
    },
    (k) => {
      k.heading("Impact / effort matrix", "High impact at the top, low effort on the left. Start with the quick wins.", 1288);
      quadrants(
        k,
        [
          { label: "Quick wins", color: "4", hint: "High impact, low effort", prompts: ["Reminder emails"] },
          { label: "Big bets", color: "5", hint: "High impact, high effort", prompts: ["Bank integration"] },
          { label: "Fill-ins", color: "3", hint: "Low impact, low effort", prompts: ["Dark logo"] },
          { label: "Money pit", color: "1", hint: "Low impact, high effort", prompts: ["Own payment network"] },
        ],
        { axisY: "Impact ↑", axisX: "Effort → higher to the right" },
      );
    },
  ),
  tpl(
    {
      id: "decision-matrix",
      name: "Decision matrix",
      category: "Planning",
      purpose: "Options scored against weighted criteria, so a decision is made on the record.",
      minutes: 40,
      group: [2, 8],
      keywords: ["weighted", "criteria", "options", "choose"],
      steps: [
        { title: "Options", minutes: 5, prompt: "The options on the table, one per row.", frame: "Options and criteria", mode: "discuss" },
        { title: "Criteria and weights", minutes: 10, prompt: "What matters, weighted 1 to 5.", mode: "discuss" },
        { title: "Score", minutes: 15, prompt: "Score each option 1 to 5 per criterion.", mode: "silent" },
        { title: "Decide", minutes: 10, prompt: "Write the decision and why in the Decision frame.", frame: "Decision", mode: "discuss" },
      ],
    },
    (k) => {
      const tw = 1040;
      k.heading("Decision matrix", "Score each option per criterion; weights say what matters most.", tw + 2 * PAD);
      k.frame("Options and criteria", 0, TOP, tw + 2 * PAD, 320 + 2 * PAD);
      k.table(
        "Decision matrix",
        [
          ["Option", "Cost (×3)", "Speed (×2)", "Risk (×2)", "Fit (×1)", "Total"],
          ["Option A", "", "", "", "", ""],
          ["Option B", "", "", "", "", ""],
          ["Option C", "", "", "", "", ""],
        ],
        PAD,
        TOP + PAD,
        tw,
        320,
      );
      const y = TOP + 320 + 2 * PAD + GAP;
      const hw = (tw + 2 * PAD - GAP) / 2;
      k.frame("Decision", 0, y, hw, 280, "4");
      k.shape("decision", "We choose…", PAD, y + 72, 208, 136, "4");
      k.sticky("Because it is fastest at acceptable cost", PAD + 240, y + 60, { color: "4" });
      k.area("Open questions", hw + GAP, y, hw, 280, { color: "6", hint: "What we still need to find out", prompts: ["Can B start in May?"] });
    },
  ),
  tpl(
    {
      id: "pre-mortem",
      name: "Pre-mortem",
      category: "Planning",
      purpose: "Imagine the project failed a year from now, find out why, and prevent it today.",
      minutes: 45,
      group: [3, 10],
      keywords: ["risk", "failure", "premortem"],
      steps: [
        { title: "Set the scene", minutes: 3, prompt: "“It is a year from now. The project failed.”", frame: "The failure", mode: "discuss" },
        { title: "Why it failed", minutes: 10, prompt: "Every reason you can think of, privately.", frame: "What went wrong", mode: "private" },
        { title: "Cluster and vote", minutes: 10, prompt: "Group, then three votes on the most likely causes.", mode: "vote" },
        { title: "Warning signs", minutes: 8, prompt: "How would we notice early?", frame: "Warning signs", mode: "silent" },
        { title: "Prevent", minutes: 14, prompt: "One measure and an owner per top cause.", frame: "How we prevent it", mode: "discuss" },
      ],
    },
    (k) => {
      const total = 3 * W + 2 * GAP;
      k.heading("Pre-mortem", "A year from now the project has failed. Why? And what do we do today?", total);
      k.area("The failure", 0, TOP, total, 240, { color: "1", hint: "Describe the failure in one line", prompts: ["The launch slipped to autumn"], size: 144 });
      columns(
        k,
        [
          { label: "What went wrong", color: "1", hint: "Every reason, privately", prompts: ["The vendor was late"] },
          { label: "Warning signs", color: "2", hint: "How we would notice early", prompts: ["No test build by June"] },
          { label: "How we prevent it", color: "4", hint: "A measure and an owner", prompts: ["Second vendor quote"] },
        ],
        W,
        560,
        TOP + 240 + GAP,
      );
    },
  ),
  tpl(
    {
      id: "kanban",
      name: "Kanban",
      category: "Planning",
      purpose: "Backlog, to do, doing, done. Limit the work in progress.",
      minutes: 15,
      group: [1, 10],
      keywords: ["board", "tasks", "flow"],
      steps: [
        { title: "Fill the backlog", minutes: 5, prompt: "One sticky per piece of work.", frame: "Backlog", mode: "silent" },
        { title: "Pull", minutes: 5, prompt: "Pull what starts this week into To do.", frame: "To do", mode: "discuss" },
        { title: "Make tasks", minutes: 5, prompt: "Arrange → Backlog turns the column into tasks in Work.", mode: "discuss" },
      ],
    },
    (k) => {
      const w = 360;
      k.heading("Kanban", "Pull work from left to right. Keep Doing short.", 4 * w + 3 * GAP);
      columns(
        k,
        [
          { label: "Backlog", hint: "Everything we might do", prompts: ["Write the onboarding email"] },
          { label: "To do", color: "3", hint: "Starts this week" },
          { label: "Doing", color: "5", hint: "At most three" },
          { label: "Done", color: "4", hint: "Finished and checked" },
        ],
        w,
        640,
      );
    },
  ),
  tpl(
    {
      id: "agenda",
      name: "Meeting agenda",
      category: "Planning",
      purpose: "Topics with owner and time, plus decisions and action items captured during the meeting.",
      minutes: 60,
      group: [2, 12],
      keywords: ["meeting", "minutes", "actions"],
      steps: [
        { title: "Agenda", minutes: 5, prompt: "Walk through the topics and timeboxes.", frame: "Agenda", mode: "present" },
        { title: "Topics", minutes: 45, prompt: "One topic at a time; capture decisions as you go.", frame: "Decisions", mode: "discuss" },
        { title: "Actions", minutes: 10, prompt: "Every action gets an owner; Arrange → Backlog makes the tasks.", frame: "Action items", mode: "discuss" },
      ],
    },
    (k) => {
      const tw = 832;
      k.heading("Meeting agenda", "Topics with owner and time. Decisions and actions are captured live.", tw + 2 * PAD);
      k.frame("Agenda", 0, TOP, tw + 2 * PAD, 248 + 2 * PAD);
      k.table(
        "Agenda",
        [
          ["Topic", "Owner", "Minutes", "Outcome"],
          ["", "", "10", ""],
          ["", "", "20", ""],
          ["", "", "15", ""],
        ],
        PAD,
        TOP + PAD,
        tw,
        248,
      );
      const y = TOP + 248 + 2 * PAD + GAP;
      const hw = (tw + 2 * PAD - GAP) / 2;
      k.area("Decisions", 0, y, hw, 304, { color: "4", hint: "What we decided", prompts: ["Go with option B"] });
      k.area("Action items", hw + GAP, y, hw, 304, { color: "3", hint: "Who does what by when", prompts: ["Alex: send the offer by Friday"] });
    },
  ),

  // ---------------------------------------------------------------- Icebreakers
  tpl(
    {
      id: "check-in",
      name: "Weather check-in",
      category: "Icebreakers",
      purpose: "Everyone places a sticky on the weather that matches their mood, then says one sentence.",
      minutes: 10,
      group: [3, 15],
      keywords: ["icebreaker", "mood", "energy", "check in"],
      steps: [
        { title: "Place yourself", minutes: 3, prompt: "Put a sticky with your name on today's weather.", mode: "silent" },
        { title: "One sentence each", minutes: 6, prompt: "Go round: one sentence on why.", mode: "present" },
        { title: "Into the session", minutes: 1, prompt: "Thank everyone, name what is next.", mode: "discuss" },
      ],
    },
    (k) => {
      const w = 300;
      const total = 4 * w + 3 * GAP;
      k.heading("Weather check-in", "How is your weather today? Put your name on it, then say one sentence.", total);
      const kinds: [string, string, string, string][] = [
        ["Sunny", "sun", "4", "Full of energy"],
        ["Cloudy", "cloud", "5", "Fine, a bit tired"],
        ["Windy", "leaf", "2", "A lot going on"],
        ["Stormy", "zap", "1", "Rough day"],
      ];
      kinds.forEach(([label, icon, color, hint], i) => {
        const x = i * (w + GAP);
        k.frame(label, x, TOP, w, 440, color);
        k.icon(icon, hint, x + (w - 96) / 2, TOP + PAD, 96);
        k.sticky(i === 0 ? "Alex" : "", x + (w - P) / 2, TOP + PAD + 128 + 32, { color });
      });
      // Empty prompt stickies are not prompts: drop all but the first.
      k.nodes = k.nodes.filter((n) => !(n.type === "sticky" && !n.text));
    },
  ),
  tpl(
    {
      id: "hopes-fears",
      name: "Hopes and fears",
      category: "Icebreakers",
      purpose: "What people hope to get from the session and what they worry about, said out loud at the start.",
      minutes: 15,
      group: [3, 15],
      keywords: ["icebreaker", "expectations", "kickoff"],
      steps: [
        { title: "Write", minutes: 4, prompt: "One hope, one fear each.", mode: "private" },
        { title: "Reveal and read", minutes: 8, prompt: "Read them aloud; group the duplicates.", mode: "cluster" },
        { title: "Agreements", minutes: 3, prompt: "Note how we keep the fears from coming true.", frame: "Our agreements", mode: "discuss" },
      ],
    },
    (k) => {
      const total = 3 * W + 2 * GAP;
      k.heading("Hopes and fears", "One hope and one fear each, read out at the start.", total);
      columns(
        k,
        [
          { label: "Hopes", color: "4", hint: "What I want to leave with", prompts: ["A plan we all believe in"] },
          { label: "Fears", color: "1", hint: "What I worry about", prompts: ["We talk and nothing changes"] },
          { label: "Our agreements", color: "5", hint: "How we keep the fears away", prompts: ["Every topic ends with an owner"] },
        ],
        W,
        480,
      );
    },
  ),
];
