# Autonomous AI Research Engineer

## 1. Vision

Build a persistent, autonomous AI research framework that acts as an AI/ML research engineer. It should take over repetitive and time-consuming research engineering work—paper reproduction, implementation, experimentation, ablations, debugging, evaluation, and reporting—so researchers can focus on ideas, hypotheses, and scientific direction.

The framework should operate over extended periods, work independently toward user-defined objectives, and incorporate human guidance when needed. It should maximize useful research progress while making efficient use of available hardware and minimizing unnecessary LLM/token consumption.

## 2. Operating Model

The target is **high autonomy with transparent, configurable human oversight**.

Given an objective such as “reproduce this paper, investigate discrepancies, and explore improvements,” the agent should:

1. Break the objective into an executable research plan.
2. Read relevant literature and understand the proposed method.
3. Set up the environment, implement the method, and reproduce baseline results.
4. Run experiments, ablations, and alternative approaches.
5. Investigate failures and debug implementation or experimental issues.
6. Track results and update its understanding of the problem.
7. Decide what to investigate next, explain why, and continue working.
8. Periodically report progress and incorporate user guidance.

The user should be able to set the primary objective and constraints without having to micromanage every experiment.

## 3. Core Capabilities

### 3.1 Paper Reproduction

- Interpret papers, methods, equations, experimental settings, and reported results.
- Implement methods and reproduce baselines.
- Identify discrepancies between reproduced and reported results.
- Track implementation choices, assumptions, datasets, configurations, and reproducibility gaps.

### 3.2 Experimentation and Ablations

- Design and execute controlled experiments.
- Test hyperparameters, architectures, training procedures, losses, and other proposed ideas.
- Run ablations to measure the contribution of individual components.
- Compare alternatives using consistent evaluation protocols.
- Preserve experiment configurations, code versions, metrics, and outputs.

### 3.3 Autonomous Debugging and Recovery

- Detect failed runs, software bugs, unstable training, and resource-related failures.
- Diagnose likely causes and try reasonable fixes independently.
- Validate that a fix resolves the issue without silently changing the scientific objective.
- Escalate to the user when reasonable recovery attempts are exhausted, important resources or information are missing, or a major methodological decision is needed.
- If the original approach is infeasible, propose alternatives and explain the implications before materially changing the methodology.

### 3.4 Long-Term Research Execution

- Continue working across long-running sessions and extended time periods.
- Persist project state, decisions, experiment history, and next steps across restarts.
- Avoid repeating failed or already completed work unnecessarily.
- Re-plan as new evidence emerges while retaining the user's primary objective.

### 3.5 Research Communication

The agent should make its work understandable without requiring the user to inspect raw logs or code.

It should provide:

- **Periodic reports:** concise summaries of progress, completed work, current status, and blockers.
- **Event-based updates:** important discoveries, failures, milestones, and changes in direction.
- **Next-step previews:** what it intends to try next and why.
- **Reasoning summaries:** why an approach might work, what could make it fail, and what result would validate or reject the hypothesis.
- **Decision requests:** clear requests for user input when necessary.

Communication should be accessible and plain-language by default, with technical details, metrics, logs, and implementation information available when needed. The agent must distinguish verified findings from hypotheses, assumptions, and uncertainty.

## 4. Persistent Research Knowledge

Three complementary records should preserve the project's evolving knowledge.

### 4.1 Research Journal

A chronological record of meaningful research activity and decisions.

Each entry should capture:

- Timestamp and research objective.
- Problem or question being investigated.
- Hypothesis and rationale.
- Changes made to code, architecture, data, or configuration.
- Experiment setup and results.
- Interpretation, limitations, and lessons learned.
- Decision taken and proposed next direction.

Entries should be linked where useful. For example, a later experiment may address a failure found in an earlier one. The journal should preserve unsuccessful and inconclusive attempts as well as successful results.

### 4.2 Research Evolution Matrix

A structured record of every meaningful iteration, allowing the agent and researcher to compare progress across different research dimensions.

Potential dimensions include:

| Category | Example metrics |
|---|---|
| Predictive performance | Accuracy, precision, recall, F1, task-specific metrics |
| Efficiency | Inference latency, throughput |
| Model complexity | Parameter count, FLOPs, model size |
| Training | Training time, convergence behavior |
| Resource use | GPU/CPU utilization, memory, storage, energy |
| Robustness | Noise tolerance, domain generalization, distribution-shift performance |
| Reliability | Run-to-run variance, reproducibility |
| Cost | Compute cost and LLM/token consumption |

Every iteration should retain its experiment configuration, code revision, dataset/version, evaluation protocol, and hardware context. Comparisons must account for differences in hardware, batch size, precision, data splits, and other relevant conditions.

The matrix should preserve all meaningful iterations, not only the latest or best result.

### 4.3 Research Hypothesis Graph

A linked representation of the reasoning behind the research:

**Observation → Root-cause hypothesis → Supporting or rejecting evidence → Proposed intervention → Experiment → Result → Updated hypothesis or next direction.**

This graph should connect papers, techniques, problems, hypotheses, experiments, and findings. It should retain rejected, inconclusive, and partially supported hypotheses so the agent can learn from prior work and avoid repeating unproductive directions.

## 5. Cross-Domain Scientific Reasoning and Research Synthesis

A central differentiator is the ability to understand the underlying problem rather than search only within the project's original domain.

When the agent encounters a new failure or limitation, it should:

1. Observe and characterize the failure.
2. Investigate its root cause using relevant evidence, diagnostics, and experiments.
3. Abstract the underlying problem into more general concepts.
4. Identify related principles and solution approaches across scientific domains.
5. Search relevant literature beyond the immediate application area.
6. Assess whether candidate techniques can transfer to the current problem.
7. Form a falsifiable hypothesis and test it experimentally.

### Example: Cross-domain transfer in an AI WAF

A WAF model performs well on familiar websites but generalizes poorly to unseen websites.

- **Observed issue:** Performance drops on new websites.
- **Root-cause investigation:** Website-specific information is encoded in embeddings, allowing classifier heads to memorize domain identity instead of learning generalizable attack characteristics.
- **Problem abstraction:** Domain-specific or spurious information is influencing learned representations, causing poor domain generalization.
- **Cross-domain exploration:** Investigate domain generalization, domain-invariant representation learning, causal representation learning, and related fields—not only WAF papers.
- **Candidate transfer:** Explore a domain-invariance loss proposed in another research context.
- **Validation:** Implement it and test whether unseen-website performance improves under controlled evaluation.

The framework should understand the principles behind a technique, not merely match keywords between papers.

### Research Synthesis

The agent should build a knowledge base of reusable techniques, their intended purposes, assumptions, limitations, dependencies, and empirical evidence. It can then propose combinations of techniques from different papers or domains.

For each proposed combination, it should provide:

- **Scientific rationale:** Why the components might work together.
- **Compatibility assessment:** Whether their assumptions and architectures are compatible.
- **Expected trade-offs:** Potential benefits and costs.
- **Falsifiable hypothesis:** What measurable result would support or reject the idea.
- **Validation plan:** Controlled experiments and ablations to test the contribution of each component.

The agent must not assume that combining techniques will improve results. For example, removing domain information can hurt performance if that information is genuinely predictive.

It should also investigate prior work before presenting a combination as novel.

## 6. Multi-Objective Optimization

Research progress should not be reduced to a single metric. The framework should track trade-offs across objectives such as accuracy, latency, model size, robustness, training cost, and resource consumption.

Use **Pareto-frontier analysis** to identify non-dominated candidates: solutions for which no objective can be improved without worsening at least one other objective.

This allows the researcher to compare different trade-offs and select candidates according to the project's priorities. The agent should also search for improvements that advance multiple objectives simultaneously.

## 7. Hardware and Cost Orchestration

The framework should manage available infrastructure to maximize useful research throughput while avoiding unnecessary resource contention.

Responsibilities include:

- Monitor GPU, CPU, RAM, storage, and other available resources.
- Schedule and prioritize experiments.
- Manage concurrent jobs and resource allocation.
- Detect idle or underutilized hardware and make better use of it.
- Track resource consumption and experiment costs.
- Minimize unnecessary LLM calls and token usage.
- Use appropriately sized models for different tasks, caching and reusing results where possible.
- Preserve experiment state and recover safely from interruptions.

Resource optimization should not compromise experiment validity or reproducibility.

## 8. Human-in-the-Loop Oversight

The researcher sets the primary objective, constraints, and priorities. The agent operates independently within those boundaries.

It should seek user input when:

- A major change in research direction is proposed.
- The objective or evaluation criteria are ambiguous.
- Important resources, permissions, or data are unavailable.
- Reasonable debugging or recovery attempts have been exhausted.
- A methodological change could affect the validity or interpretation of results.

The agent should proactively monitor secondary weaknesses—such as latency, memory use, robustness, or poor recall—even when the original objective focuses on another dimension. It should rank these findings, explain their significance, and propose follow-up directions without silently abandoning the primary objective.

## 9. Guiding Principles

1. **Evidence over assertion:** Separate measured results from hypotheses and assumptions.
2. **Reproducibility:** Preserve code, data, configurations, seeds, environments, and evaluation conditions.
3. **Traceability:** Make it possible to understand why each experiment was run and how each conclusion was reached.
4. **Scientific discipline:** Use controlled experiments and ablations rather than unsupported combinations of ideas.
5. **Cross-domain thinking:** Search for transferable principles beyond the immediate research field.
6. **Transparency:** Keep the researcher informed about progress, decisions, uncertainty, and next steps.
7. **Persistent learning:** Retain useful knowledge from successful, failed, and inconclusive experiments.
8. **Resource awareness:** Optimize compute and token usage without sacrificing research quality.
9. **Human direction:** Preserve researcher control over objectives, constraints, and significant decisions.

## 10. Overall Goal

Create an autonomous research engineering framework that can take a research objective, execute the engineering and experimental workload, investigate unexpected problems, discover relevant ideas across scientific domains, test new hypotheses, and continuously improve its results.

It should function as a persistent research partner: independently doing the heavy lifting, maintaining a rigorous record of what it learns, explaining what it is doing and why, and keeping the researcher in control of the scientific direction.
