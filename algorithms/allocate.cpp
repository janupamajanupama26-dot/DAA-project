
#include <iostream>
#include <vector>
#include <algorithm>
using namespace std;

struct Booking {
    int start;
    int end;
    int quantity;
};

struct Equipment {
    int id;
    int required;
    int unitCost;
    int priority;
    int totalQuantity;
    int available;
    long long totalCost;
    vector<Booking> bookings;
};

struct SearchResult {
    vector<int> quantities;
    long long bestValue = -1;
    long long bestCost = 0;
};

// ==================================================
// ALGORITHM 1: SELECTION SORT
// Highest priority first.
// Time: O(n^2), Auxiliary space: O(1)
// ==================================================

void selectionSort(vector<Equipment>& items) {
    int n = static_cast<int>(items.size());

    for (int i = 0; i < n - 1; i++) {
        int highest = i;

        for (int j = i + 1; j < n; j++) {
            if (items[j].priority > items[highest].priority) {
                highest = j;
            }
        }

        if (highest != i) {
            swap(items[i], items[highest]);
        }
    }
}

// ==================================================
// ALGORITHM 2: MERGE SORT
// Lowest rental cost first.
// Time: O(n log n), Auxiliary space: O(n)
// ==================================================

void merge(
    vector<Equipment>& items,
    int left,
    int mid,
    int right
) {
    vector<Equipment> temp;

    int i = left;
    int j = mid + 1;

    while (i <= mid && j <= right) {
        if (items[i].unitCost <= items[j].unitCost) {
            temp.push_back(items[i++]);
        } else {
            temp.push_back(items[j++]);
        }
    }

    while (i <= mid) temp.push_back(items[i++]);
    while (j <= right) temp.push_back(items[j++]);

    for (int k = 0; k < static_cast<int>(temp.size()); k++) {
        items[left + k] = temp[k];
    }
}

void mergeSort(vector<Equipment>& items, int left, int right) {
    if (left >= right) return;

    int mid = left + (right - left) / 2;

    mergeSort(items, left, mid);
    mergeSort(items, mid + 1, right);
    merge(items, left, mid, right);
}

// ==================================================
// RESOURCE AVAILABILITY
// Direct interval-overlap checking.
// Time: O(b^2), b = existing bookings.
// ==================================================

int calculateAvailable(
    const Equipment& item,
    int eventStart,
    int eventEnd
) {
    vector<int> candidateTimes;
    candidateTimes.push_back(eventStart);

    for (const Booking& booking : item.bookings) {
        if (booking.start < eventEnd &&
            booking.end > eventStart) {
            candidateTimes.push_back(
                max(booking.start, eventStart)
            );
        }
    }

    int maximumBooked = 0;

    for (int time : candidateTimes) {
        int activeQuantity = 0;

        for (const Booking& booking : item.bookings) {
            if (booking.start <= time && booking.end > time) {
                activeQuantity += booking.quantity;
            }
        }

        maximumBooked = max(maximumBooked, activeQuantity);
    }

    return max(0, item.totalQuantity - maximumBooked);
}

// ==================================================
// ALGORITHM 3: 0/1 KNAPSACK
// Dynamic Programming with 1D memory optimisation.
//
// Weight = complete requirement rental cost.
// Value = priority * required quantity.
//
// Time: O(nB)
// Space: O(B)
// ==================================================

vector<int> knapsack(
    const vector<Equipment>& items,
    int budget
) {
    int n = static_cast<int>(items.size());

    vector<long long> dp(budget + 1, 0);

    // Store decisions for reconstructing selected items.
    vector<vector<unsigned char>> chosen(
        n,
        vector<unsigned char>(budget + 1, 0)
    );

    for (int i = 0; i < n; i++) {
        const Equipment& item = items[i];

        long long weight = item.totalCost;

        long long value =
            static_cast<long long>(item.priority) *
            item.required;

        if (item.available < item.required ||
            weight > budget) {
            continue;
        }

        if (weight == 0) {
            for (int w = 0; w <= budget; w++) {
                dp[w] += value;
                chosen[i][w] = 1;
            }
            continue;
        }

        int itemWeight = static_cast<int>(weight);

        for (int w = budget; w >= itemWeight; w--) {
            long long candidate =
                dp[w - itemWeight] + value;

            if (candidate > dp[w]) {
                dp[w] = candidate;
                chosen[i][w] = 1;
            }
        }
    }

    vector<int> selected(n, 0);
    int remainingBudget = budget;

    for (int i = n - 1; i >= 0; i--) {
        if (chosen[i][remainingBudget]) {
            selected[i] = 1;
            remainingBudget -=
                static_cast<int>(items[i].totalCost);
        }
    }

    return selected;
}

// ==================================================
// ALGORITHM 4: BACKTRACKING
//
// Supports partial allocation.
//
// Each item can receive any quantity from zero to
// min(required, available), subject to budget.
//
// Objective: maximise allocated priority value.
// Tie-break: lower total rental cost.
//
// Worst-case time: O((Q + 1)^n)
// Q = maximum quantity considered per item.
// ==================================================

void backtrack(
    const vector<Equipment>& items,
    int index,
    int budget,
    long long currentCost,
    long long currentValue,
    vector<int>& current,
    SearchResult& result
) {
    if (currentCost > budget) return;

    if (index == static_cast<int>(items.size())) {
        if (currentValue > result.bestValue ||
            (currentValue == result.bestValue &&
             (result.bestValue == -1 ||
              currentCost < result.bestCost))) {

            result.bestValue = currentValue;
            result.bestCost = currentCost;
            result.quantities = current;
        }
        return;
    }

    const Equipment& item = items[index];

    int maximumQuantity =
        min(item.required, item.available);

    // Explore higher quantities first.
    for (int quantity = maximumQuantity;
         quantity >= 0;
         quantity--) {

        long long cost =
            static_cast<long long>(quantity) *
            item.unitCost;

        if (currentCost + cost > budget) continue;

        current[index] = quantity;

        backtrack(
            items,
            index + 1,
            budget,
            currentCost + cost,
            currentValue +
                static_cast<long long>(quantity) *
                item.priority,
            current,
            result
        );
    }

    current[index] = 0;
}

// ==================================================
// MAIN PROGRAM
// Compatible with existing Node.js output parser.
// ==================================================

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    int budget, n;

    if (!(cin >> budget >> n)) {
        cerr << "ERROR: Invalid input header.\n";
        return 1;
    }

    if (budget < 0 || budget > 1000000 ||
        n < 0 || n > 100) {
        cerr << "ERROR: Invalid budget or equipment count.\n";
        return 1;
    }

    int eventStart, eventEnd;

    if (!(cin >> eventStart >> eventEnd) ||
        eventStart < 0 ||
        eventEnd > 1440 ||
        eventStart >= eventEnd) {
        cerr << "ERROR: Invalid event time interval.\n";
        return 1;
    }

    vector<Equipment> items;
    items.reserve(n);

    for (int i = 0; i < n; i++) {
        Equipment item;
        int bookingCount;

        if (!(cin >>
            item.id >>
            item.required >>
            item.unitCost >>
            item.priority >>
            item.totalQuantity >>
            bookingCount)) {

            cerr << "ERROR: Invalid equipment input.\n";
            return 1;
        }

        if (item.id <= 0 ||
            item.required <= 0 ||
            item.unitCost < 0 ||
            item.priority < 1 ||
            item.priority > 5 ||
            item.totalQuantity < 0 ||
            bookingCount < 0 ||
            bookingCount > 10000) {

            cerr << "ERROR: Invalid equipment values.\n";
            return 1;
        }

        item.bookings.reserve(bookingCount);

        for (int j = 0; j < bookingCount; j++) {
            Booking booking;

            if (!(cin >>
                booking.start >>
                booking.end >>
                booking.quantity)) {

                cerr << "ERROR: Invalid booking input.\n";
                return 1;
            }

            if (booking.start < 0 ||
                booking.end > 1440 ||
                booking.start >= booking.end ||
                booking.quantity <= 0) {

                cerr << "ERROR: Invalid booking values.\n";
                return 1;
            }

            item.bookings.push_back(booking);
        }

        item.totalCost =
            static_cast<long long>(item.required) *
            item.unitCost;

        item.available = calculateAvailable(
            item,
            eventStart,
            eventEnd
        );

        items.push_back(item);
    }

    // Selection Sort.
    vector<Equipment> prioritySorted = items;
    selectionSort(prioritySorted);

    // Merge Sort.
    vector<Equipment> costSorted = items;

    if (!costSorted.empty()) {
        mergeSort(
            costSorted,
            0,
            static_cast<int>(costSorted.size()) - 1
        );
    }

    // Knapsack candidate selection.
    vector<int> selected =
        knapsack(prioritySorted, budget);

    vector<int> knapsackFlags(costSorted.size(), 0);

    for (int i = 0; i < static_cast<int>(costSorted.size()); i++) {
        for (int j = 0; j < static_cast<int>(prioritySorted.size()); j++) {
            if (costSorted[i].id == prioritySorted[j].id) {
                knapsackFlags[i] = selected[j];
                break;
            }
        }
    }

    // Backtracking determines final quantities.
    vector<int> current(costSorted.size(), 0);
    SearchResult result;

    backtrack(
        costSorted,
        0,
        budget,
        0,
        0,
        current,
        result
    );

    // Preserve existing output protocol.
    cout << "EVENTKIT_RESULT\n";

    long long totalCost = 0;
    int allocatedTypes = 0;
    int allocatedUnits = 0;

    for (int i = 0; i < static_cast<int>(costSorted.size()); i++) {
        int quantity = result.quantities.empty()
            ? 0
            : result.quantities[i];

        long long cost =
            static_cast<long long>(quantity) *
            costSorted[i].unitCost;

        totalCost += cost;

        if (quantity > 0) {
            allocatedTypes++;
            allocatedUnits += quantity;
        }

        cout
            << costSorted[i].id << " "
            << quantity << " "
            << cost << " "
            << costSorted[i].available << " "
            << knapsackFlags[i]
            << "\n";
    }

    cout
        << "SUMMARY "
        << totalCost << " "
        << allocatedTypes << " "
        << allocatedUnits
        << "\n";

    return 0;
}
