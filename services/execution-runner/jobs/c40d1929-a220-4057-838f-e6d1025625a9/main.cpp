#include <iostream>
#include <vector>

int main() {
    int n;
    cin >> n;
    std::vector<int> values(n);
    for (int& value : values) std::cin >> value;
    std::cout << "ready\n";
    return 0;
}